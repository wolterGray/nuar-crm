const express = require('express');
const {prisma: defaultPrisma} = require('../services/prismaClient');
const {requireAdminOrOwner, isOwnerAuth, invalidateUserCache} = require('../middleware/auth');
const {PERMISSION_GROUPS} = require('../constants/permissions');
const {recordAuditLog, recordErrorEvent} = require('../services/loggingService');
const {runSerializableTransaction} = require('../services/serializableTransaction');
const {assertRecordVersion, getRequestVersion, staleWriteError} = require('../domain/optimisticConcurrency');
const {getHttpErrorResponse} = require('../utils/httpErrors');
const {
  isPasswordResetSmtpConfigured,
  sendPasswordResetEmail,
} = require('../services/passwordResetEmailService');
const {
  createPasswordResetTokenPayload,
  isProduction,
} = require('../utils/passwordResetTokens');
const {
  createStrongTemporaryPassword,
  hashPassword,
  normalizeEmail,
  validatePasswordStrength,
} = require('../utils/passwordAuth');

const USER_ROLES = new Set(['owner', 'admin', 'manager', 'staff', 'readonly']);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_SELECT = {
  createdAt: true,
  email: true,
  employeeId: true,
  id: true,
  isActive: true,
  failedLoginCount: true,
  lastLoginAt: true,
  lockedUntil: true,
  name: true,
  permissions: true,
  role: true,
  updatedAt: true,
  employee: {
    select: {
      id: true,
      name: true,
      role: true,
    },
  },
};

const serializeUser = (user, sessionSummary = null) => {
  const permissions = (user.permissions && typeof user.permissions === 'object') ? user.permissions : {};
  const isLoginLocked = Boolean(
    user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now(),
  );
  return {
    createdAt: user.createdAt,
    email: user.email,
    employeeId: user.employeeId || null,
    employeeName: user.employee?.name || null,
    employee: user.employee ? { id: user.employee.id, name: user.employee.name, role: user.employee.role } : null,
    id: user.id,
    isActive: user.isActive,
    failedLoginCount: user.failedLoginCount || 0,
    isLoginLocked,
    lastLoginAt: user.lastLoginAt,
    lockedUntil: user.lockedUntil || null,
    activeSessionCount: sessionSummary?.count || 0,
    lastSessionAt: sessionSummary?.lastUsedAt || null,
    mustChangePassword: Boolean(permissions.mustChangePassword),
    name: user.name || '',
    permissions,
    role: user.role,
    updatedAt: user.updatedAt,
  };
};

const parseUserPayload = (body = {}) => {
  const email = normalizeEmail(body.email);
  const name = String(body.name ?? '').trim();
  const role = String(body.role ?? 'staff').trim().toLowerCase();

  if (!email || !EMAIL_PATTERN.test(email)) {
    const error = new Error('Укажите корректный email');
    error.status = 422;
    throw error;
  }

  if (!USER_ROLES.has(role)) {
    const error = new Error('Выбрана некорректная роль');
    error.status = 422;
    throw error;
  }

  const rawEmployeeId = body.employeeId !== undefined && body.employeeId !== null && String(body.employeeId).trim() !== ''
    ? Number(body.employeeId)
    : null;

  if (rawEmployeeId !== null && (!Number.isInteger(rawEmployeeId) || rawEmployeeId <= 0)) {
    const error = new Error('Некорректный ID сотрудника');
    error.status = 422;
    throw error;
  }

  const permissions =
    body.permissions && typeof body.permissions === 'object' && !Array.isArray(body.permissions)
      ? body.permissions
      : undefined;

  return { email, name, role, employeeId: rawEmployeeId, permissions };
};

function createUsersRouter({
  prismaClient = defaultPrisma,
  sendResetEmail = sendPasswordResetEmail,
  checkSmtpConfigured = isPasswordResetSmtpConfigured,
} = {}) {
  const router = express.Router();
  const prisma = prismaClient;

  const ensureCanChangeOwnerStatus = async (
    tx,
    user,
    {nextIsActive = user.isActive, nextRole = user.role} = {},
  ) => {
    const demotesActiveOwner =
      user.role === 'owner' &&
      user.isActive &&
      (nextRole !== 'owner' || nextIsActive === false);

    if (!demotesActiveOwner) return;

    const activeOwnerCount = await tx.user.count({where: {isActive: true, role: 'owner'}});
    if (activeOwnerCount <= 1) {
      const error = new Error('Нельзя отключить или понизить единственного активного владельца');
      error.status = 409;
      throw error;
    }
  };

  const auditUserAction = (req, {action, after = null, before = null, userId = null}, tx = prisma) =>
    recordAuditLog(tx, req, {
      action,
      after,
      before,
      entity: 'User',
      entityId: userId === null || userId === undefined ? null : String(userId),
    });

  const logResetEmailFailure = (req, user, reason) =>
    recordErrorEvent(prisma, {
      context: {
        email: user.email,
        path: req.originalUrl,
        reason,
        smtpConfigured: checkSmtpConfigured(),
        userId: user.id,
      },
      message: 'User reset email was not sent',
      severity: checkSmtpConfigured() ? 'error' : 'critical',
      source: 'users.password-reset-email',
    });

  const issueResetToken = async (tx, req, userId) => {
    const token = createPasswordResetTokenPayload({
      origin: req.headers?.origin,
    });

    await tx.passwordResetToken.updateMany({
      where: {userId, usedAt: null},
      data: {usedAt: new Date()},
    });
    await tx.passwordResetToken.create({
      data: {
        expiresAt: token.expiresAt,
        ip: req.ip || req.headers?.['x-forwarded-for'] || null,
        tokenHash: token.tokenHash,
        userAgent: req.headers?.['user-agent'] || null,
        userId,
      },
    });
    return token;
  };

  const deliverResetToken = async (req, user, {expiresAt, resetUrl}) => {
    let emailResult;
    try {
      emailResult = await sendResetEmail({email: user.email, resetUrl});
    } catch (error) {
      emailResult = {sent: false, reason: error?.message || 'email failed'};
      await recordErrorEvent(prisma, {
        context: {
          email: user.email,
          path: req.originalUrl,
          userId: user.id,
        },
        error,
        message: 'User reset email send failed',
        source: 'users.password-reset-email',
      });
    }

    await auditUserAction(req, {
      action: emailResult.sent ? 'user reset email sent' : 'user reset email failed',
      after: {
        email: user.email,
        emailStatus: emailResult.sent ? 'sent' : emailResult.reason,
        expiresAt,
        messageId: emailResult.messageId || null,
      },
      userId: user.id,
    });

    if (!emailResult.sent && isProduction()) {
      await logResetEmailFailure(req, user, emailResult.reason || 'email not sent');
    }

    return {
      emailResult,
      expiresAt,
      smtpConfigured: Boolean(checkSmtpConfigured()),
      resetUrl,
    };
  };

  const handleRouteError = async (req, res, error, context = {}) => {
    const response = getHttpErrorResponse(error);
    const {status} = response;
    const message =
      error?.code === 'P2002'
        ? (error?.meta?.target?.includes?.('employeeId')
            ? 'Этот сотрудник уже привязан к другому пользователю'
            : 'Пользователь с таким email уже существует')
        : status >= 500 ? 'Ошибка управления доступами' : response.message;

    if (status >= 500) {
      console.error('Users API error:', error);
      await recordErrorEvent(prisma, {
        context: {
          ...context,
          path: req.originalUrl,
        },
        error,
        message,
        source: 'users',
      });
    }

    res.status(status).json({success: false, error: message});
  };

  // Scope the management guard to this router's URL namespace. This router is
  // mounted at /api before other private routers, so an unscoped middleware
  // would reject every staff request before the matching router can handle it.
  router.use('/users', requireAdminOrOwner);

  const ensureAdminDoesNotManageOwner = (req, targetRole) => {
    if (!isOwnerAuth(req.auth) && targetRole === 'owner') {
      const error = new Error('Только владелец может управлять аккаунтом владельца');
      error.status = 403;
      throw error;
    }
  };

  const getCurrentManager = async (tx, req) => {
    const actorId = req.auth?.id ?? req.auth?.sub;
    let actor = null;
    if (actorId === 'local-admin') {
      const ownerCount = await tx.user.count({where: {role: 'owner'}});
      if (ownerCount === 0) actor = {...req.auth, isActive: true};
    } else if (Number.isInteger(Number(actorId)) && Number(actorId) > 0) {
      actor = await tx.user.findUnique({where: {id: Number(actorId)}, select: {role: true, isActive: true}});
    }
    if (!actor?.isActive || !['admin', 'owner'].includes(actor.role)) {
      throw Object.assign(new Error('Доступ запрещён'), {status: 403});
    }
    return actor;
  };

  const withManagedUser = (req, id, callback) =>
    runSerializableTransaction(async (tx) => {
      const actor = await getCurrentManager(tx, req);
      const current = await tx.user.findUnique({where: {id}, select: USER_SELECT});
      if (!current) throw Object.assign(new Error('Пользователь не найден'), {status: 404});
      ensureAdminDoesNotManageOwner({auth: actor}, current.role);
      assertRecordVersion(current, getRequestVersion(req));
      return callback(tx, current, actor);
    }, prisma);

  const updateManagedUser = async (tx, current, data) => {
    try {
      return await tx.user.update({
        data: {
          ...data,
          updatedAt: new Date(Math.max(Date.now(), new Date(current.updatedAt).getTime() + 1)),
        },
        where: {id: current.id, updatedAt: current.updatedAt},
        select: USER_SELECT,
      });
    } catch (error) {
      if (error?.code === 'P2025') throw staleWriteError();
      throw error;
    }
  };

  const revokeSessions = (tx, userId, now = new Date()) =>
    tx.authSession.updateMany({where: {userId, revokedAt: null}, data: {revokedAt: now}});

  router.get('/users', async (req, res) => {
    try {
      const [users, employees, activeSessions] = await Promise.all([
        prisma.user.findMany({
          orderBy: [{role: 'asc'}, {createdAt: 'asc'}],
          select: USER_SELECT,
        }),
        prisma.employee
          ? prisma.employee.findMany({
              orderBy: {name: 'asc'},
              select: {id: true, name: true, role: true, email: true, status: true},
            })
          : Promise.resolve([]),
        prisma.authSession
          ? prisma.authSession.findMany({
              where: {revokedAt: null, expiresAt: {gt: new Date()}},
              select: {userId: true, lastUsedAt: true},
            })
          : Promise.resolve([]),
      ]);

      const sessionSummaries = new Map();
      for (const session of activeSessions || []) {
        const current = sessionSummaries.get(session.userId) || {count: 0, lastUsedAt: null};
        current.count += 1;
        if (!current.lastUsedAt || session.lastUsedAt > current.lastUsedAt) {
          current.lastUsedAt = session.lastUsedAt;
        }
        sessionSummaries.set(session.userId, current);
      }

      res.json({
        success: true,
        smtpConfigured: Boolean(checkSmtpConfigured()),
        users: users.map((user) => serializeUser(user, sessionSummaries.get(user.id))),
        employees: (employees || []).map((emp) => ({
          id: emp.id,
          name: emp.name,
          role: emp.role,
          status: emp.status,
        })),
        permissionGroups: PERMISSION_GROUPS,
      });
    } catch (error) {
      await handleRouteError(req, res, error);
    }
  });

  router.post('/users', async (req, res) => {
    try {
      const {email, name, role, employeeId, permissions} = parseUserPayload(req.body);

      // Non-owners cannot create an owner
      if (role === 'owner' && !isOwnerAuth(req.auth)) {
        const error = new Error('Только владелец может назначать роль владельца');
        error.status = 403;
        throw error;
      }

      const deliveryMethod = String(req.body?.deliveryMethod || 'email').trim().toLowerCase();
      let temporaryPassword = null;
      const userPermissions = permissions && typeof permissions === 'object' ? {...permissions} : {};

      if (deliveryMethod === 'manual_temp') {
        const manualPassword = String(req.body?.temporaryPassword || req.body?.password || '');
        const strength = validatePasswordStrength(manualPassword, {email, role});
        if (!strength.ok || !strength.isValid) {
          const error = new Error(strength.failures?.[0] || 'Пароль не соответствует требованиям безопасности');
          error.status = 422;
          error.failures = strength.failures;
          throw error;
        }
        temporaryPassword = manualPassword;
        userPermissions.mustChangePassword = true;
      } else if (deliveryMethod === 'generate_temp') {
        temporaryPassword = createStrongTemporaryPassword({email, role});
        const strength = validatePasswordStrength(temporaryPassword, {email, role});
        if (!strength.ok || !strength.isValid) {
          const error = new Error('Не удалось сгенерировать безопасный временный пароль');
          error.status = 500;
          throw error;
        }
        userPermissions.mustChangePassword = true;
      } else {
        // default: 'email'
        temporaryPassword = createStrongTemporaryPassword({email, role});
      }

      const passwordHash = await hashPassword(temporaryPassword);
      const {user, token} = await runSerializableTransaction(async (tx) => {
        const actor = await getCurrentManager(tx, req);
        ensureAdminDoesNotManageOwner({auth: actor}, role);
        const user = await tx.user.create({
          data: {
            email,
            employeeId,
            name,
            passwordChangedAt: null,
            passwordHash,
            permissions: userPermissions,
            role,
          },
          select: USER_SELECT,
        });
        await auditUserAction(req, {
          action: 'user created',
          after: serializeUser(user),
          userId: user.id,
        }, tx);
        const usesEmail = deliveryMethod !== 'generate_temp' && deliveryMethod !== 'manual_temp';
        return {user, token: usesEmail ? await issueResetToken(tx, req, user.id) : null};
      }, prisma);

      if (deliveryMethod === 'generate_temp') {
        return res.status(201).json({
          success: true,
          user: serializeUser(user),
          deliveryMethod: 'generate_temp',
          temporaryPassword,
        });
      }

      if (deliveryMethod === 'manual_temp') {
        return res.status(201).json({
          success: true,
          user: serializeUser(user),
          deliveryMethod: 'manual_temp',
        });
      }

      const reset = await deliverResetToken(req, user, token);

      res.status(201).json({
        success: true,
        user: serializeUser(user),
        deliveryMethod: 'email',
        resetEmailSent: Boolean(reset.emailResult.sent),
        smtpConfigured: Boolean(reset.smtpConfigured),
        resetUrl: (!reset.emailResult.sent || !isProduction()) ? reset.resetUrl : undefined,
      });
    } catch (error) {
      await handleRouteError(req, res, error, {action: 'create user'});
    }
  });

  router.put('/users/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
    }

    try {
      const updated = await withManagedUser(req, id, async (tx, current, actor) => {
        const {email, name, role, employeeId, permissions} = parseUserPayload({
          email: req.body?.email ?? current.email,
          employeeId: req.body?.employeeId !== undefined ? req.body.employeeId : current.employeeId,
          name: req.body?.name ?? current.name,
          permissions: req.body?.permissions !== undefined ? req.body.permissions : current.permissions,
          role: req.body?.role ?? current.role,
        });
        const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : current.isActive;
        if (String(req.auth?.id) === String(id)) {
          if (role !== current.role) {
            throw Object.assign(new Error('Нельзя изменить собственную роль'), {status: 403});
          }
          if (permissions !== undefined && JSON.stringify(permissions) !== JSON.stringify(current.permissions || {})) {
            throw Object.assign(new Error('Нельзя изменить собственные права доступа'), {status: 403});
          }
          if (employeeId !== current.employeeId) {
            throw Object.assign(new Error('Нельзя изменить собственную привязку к мастеру'), {status: 403});
          }
          if (!isActive) {
            throw Object.assign(new Error('Нельзя отключить собственный аккаунт'), {status: 403});
          }
        }
        if (!isOwnerAuth(actor) && role === 'owner') {
          throw Object.assign(new Error('Только владелец может назначать роль владельца'), {status: 403});
        }
        await ensureCanChangeOwnerStatus(tx, current, {nextIsActive: isActive, nextRole: role});

        const nextPermissions = {...(permissions ?? current.permissions)};
        if (current.permissions?.mustChangePassword) nextPermissions.mustChangePassword = true;
        else delete nextPermissions.mustChangePassword;

        const saved = await updateManagedUser(tx, current, {
          email, employeeId, isActive, name, permissions: nextPermissions, role,
        });
        if (current.isActive && !isActive) await revokeSessions(tx, id);

        await auditUserAction(req, {
          action: 'user updated', after: serializeUser(saved), before: serializeUser(current), userId: id,
        }, tx);
        return saved;
      });
      invalidateUserCache(id);
      res.json({success: true, user: serializeUser(updated)});
    } catch (error) {
      await handleRouteError(req, res, error, {action: 'update user', userId: id});
    }
  });

  for (const [command, isActive] of [['disable', false], ['enable', true]]) {
    router.post(`/users/:id/${command}`, async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
      }
      try {
        const updated = await withManagedUser(req, id, async (tx, current) => {
          await ensureCanChangeOwnerStatus(tx, current, {nextIsActive: isActive});
          if (!isActive && String(req.auth?.id) === String(id)) {
            throw Object.assign(new Error('Нельзя отключить собственный аккаунт'), {status: 403});
          }

          const saved = await updateManagedUser(tx, current, {isActive});
          if (!isActive) await revokeSessions(tx, id);
          await auditUserAction(req, {
            action: isActive ? 'user enabled' : 'user disabled',
            after: serializeUser(saved),
            before: serializeUser(current),
            userId: id,
          }, tx);
          return saved;
        });
        invalidateUserCache(id);
        res.json({success: true, user: serializeUser(updated)});
      } catch (error) {
        await handleRouteError(req, res, error, {action: `${command} user`, userId: id});
      }
    });
  }

  router.post('/users/:id/reset-password', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
    }

    const method = String(req.body?.method || req.body?.deliveryMethod || 'email').trim().toLowerCase();
    try {
      const result = await withManagedUser(req, id, async (tx, user) => {
        if (!user.isActive) {
          throw Object.assign(new Error('Нельзя сбросить пароль отключённому пользователю'), {status: 409});
        }
        const now = new Date();
        if (method === 'generate_temp' || method === 'manual_temp') {
          const generated = method === 'generate_temp';
          const password = generated
            ? createStrongTemporaryPassword({email: user.email, role: user.role})
            : String(req.body?.temporaryPassword || req.body?.password || req.body?.manualPassword || '');
          const strength = validatePasswordStrength(password, {email: user.email, role: user.role});
          if (!strength.ok || !strength.isValid) {
            const error = new Error(generated
              ? 'Не удалось сгенерировать безопасный временный пароль'
              : strength.failures?.[0] || 'Пароль не соответствует требованиям безопасности');
            error.status = generated ? 500 : 422;
            error.failures = strength.failures;
            throw error;
          }

          const saved = await updateManagedUser(tx, user, {
            failedLoginCount: 0,
            lockedUntil: null,
            passwordChangedAt: now,
            passwordHash: await hashPassword(password),
            permissions: {...user.permissions, mustChangePassword: true},
          });
          await tx.passwordResetToken.updateMany({where: {userId: id, usedAt: null}, data: {usedAt: now}});
          await revokeSessions(tx, id, now);
          await auditUserAction(req, {
            action: generated ? 'user temporary password generated' : 'user temporary password set manually',
            after: {email: user.email, mustChangePassword: true, passwordChangedAt: now},
            userId: id,
          }, tx);
          return {user: saved, ...(generated ? {temporaryPassword: password} : {})};
        }

        const saved = await updateManagedUser(tx, user, {passwordChangedAt: now});
        const token = await issueResetToken(tx, req, id);
        await revokeSessions(tx, id, now);
        return {user: saved, token};
      });
      invalidateUserCache(id);

      if (!result.token) {
        return res.json({success: true, method, user: serializeUser(result.user), temporaryPassword: result.temporaryPassword});
      }

      const reset = await deliverResetToken(req, result.user, result.token);
      res.json({
        success: true,
        method: method === 'link' ? 'link' : 'email',
        user: serializeUser(result.user),
        resetEmailSent: Boolean(reset.emailResult.sent),
        smtpConfigured: Boolean(reset.smtpConfigured),
        resetUrl: (!reset.emailResult.sent || !isProduction() || method === 'link') ? reset.resetUrl : undefined,
      });
    } catch (error) {
      if (error.status === 422 && error.failures) {
        return res.status(422).json({success: false, error: error.message, failures: error.failures});
      }
      await handleRouteError(req, res, error, {action: 'reset user password', userId: id});
    }
  });

  router.post('/users/:id/send-reset', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
    }

    try {
      const {user, token} = await withManagedUser(req, id, async (tx, current) => {
        if (!current.isActive) {
          throw Object.assign(new Error('Нельзя отправить ссылку отключённому пользователю'), {status: 409});
        }
        const user = await updateManagedUser(tx, current, {});
        const token = await issueResetToken(tx, req, id);
        return {user, token};
      });
      invalidateUserCache(id);
      const reset = await deliverResetToken(req, user, token);
      res.json({
        success: true,
        user: serializeUser(user),
        resetEmailSent: Boolean(reset.emailResult.sent),
        smtpConfigured: Boolean(reset.smtpConfigured),
        resetUrl: reset.resetUrl,
      });
    } catch (error) {
      await handleRouteError(req, res, error, {action: 'send user reset', userId: id});
    }
  });

  router.post('/users/:id/revoke-sessions', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
    }
    try {
      const result = await withManagedUser(req, id, async (tx, user) => {
        if (String(req.auth?.id) === String(id)) {
          throw Object.assign(new Error('Свои устройства завершайте в блоке активных устройств'), {status: 403});
        }
        const saved = await updateManagedUser(tx, user, {});
        const {count} = await revokeSessions(tx, id);
        await auditUserAction(req, {
          action: 'user sessions revoked', after: {email: user.email, revokedCount: count}, userId: id,
        }, tx);
        return {user: serializeUser(saved), revokedCount: count};
      });
      invalidateUserCache(id);
      res.json({success: true, ...result});
    } catch (error) {
      await handleRouteError(req, res, error, {action: 'revoke user sessions', userId: id});
    }
  });

  router.post('/users/:id/unlock', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(422).json({success: false, error: 'Некорректный ID пользователя'});
    }
    try {
      const saved = await withManagedUser(req, id, async (tx, current) => {
        const updated = await updateManagedUser(tx, current, {failedLoginCount: 0, lockedUntil: null});
        await auditUserAction(req, {
          action: 'user login unlocked',
          after: {email: current.email, failedLoginCount: 0, lockedUntil: null},
          before: {email: current.email, failedLoginCount: current.failedLoginCount || 0, lockedUntil: current.lockedUntil || null},
          userId: id,
        }, tx);
        return updated;
      });
      invalidateUserCache(id);
      res.json({success: true, user: serializeUser(saved)});
    } catch (error) {
      await handleRouteError(req, res, error, {action: 'unlock user login', userId: id});
    }
  });

  return router;
}

const defaultRouter = createUsersRouter();
defaultRouter.createUsersRouter = createUsersRouter;
defaultRouter.parseUserPayload = parseUserPayload;

module.exports = defaultRouter;
