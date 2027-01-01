const {hasPermission, PERMISSIONS}=require('../middleware/auth');
const canViewStandbyCompensation=auth=>hasPermission(auth,PERMISSIONS.FINANCE_VIEW_SALON_STATS);
const denied=()=>Object.assign(new Error('Для изменения выплаты мастеру на подхвате нужно право доступа к финансам студии.'),{status:403,code:'STANDBY_COMPENSATION_FORBIDDEN'});
const removeStandbyCompensation=(value)=>{
  if(Array.isArray(value))return value.map(removeStandbyCompensation);
  if(!value||Object.getPrototypeOf(value)!==Object.prototype)return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='standbyCompensation').map(([key,entry])=>[key,removeStandbyCompensation(entry)]));
};
const scopeStandbyCompensation=(data,auth)=>canViewStandbyCompensation(auth)?data:removeStandbyCompensation(data);
// Absence means the caller did not (and may not) see this field; retain the
// authoritative stored amount, never interpret omission as null.
const preserveStandbyCompensation=(auth,change,record=null)=>{
  if(canViewStandbyCompensation(auth))return change;
  const before=record?.payload??record??{};
  if(Object.hasOwn(change,'standbyCompensation')||Object.hasOwn(change.payload??{},'standbyCompensation'))throw denied();
  const mode=Object.hasOwn(change,'secondMasterMode')?change.secondMasterMode:before.secondMasterMode;
  if(before.secondMasterMode==='standby' && mode!=='standby' && before.standbyCompensation!=null && before.standbyCompensation!=='')throw denied();
  if(mode==='standby'){
    change.secondMasterMode='standby';
    if(Object.hasOwn(before,'standbyCompensation'))change.standbyCompensation=before.standbyCompensation;
  }
  return change;
};
const invalidStandby=message=>Object.assign(new Error(message),{status:422});
const validateStandbyTerms = (payload, requireAmount = false) => {
  if (payload?.secondMasterMode !== 'standby') {
    if (payload?.standbyCompensation != null && payload.standbyCompensation !== '') throw invalidStandby('Выберите мастера на подхвате.');
    return;
  }
  const participants = Array.isArray(payload.parallelEmployees) ? payload.parallelEmployees : [];
  if (!(payload.isParallel || Number(payload.parallelParticipants) === 2 || /dwojga|двоих|парн|pair|couple|dla 2/i.test(payload.service || '')) ||
      Number(payload.parallelParticipants || 2) !== 2 || payload.secondaryMaster || payload.secondaryEmployeeId || participants.length > 1) {
    throw invalidStandby('Мастер на подхвате возможен только для парного массажа без второго мастера CRM.');
  }
  const amount = payload.standbyCompensation;
  if (amount == null || amount === '') {
    if (requireAmount) throw invalidStandby('Укажите выплату мастеру на подхвате.');
  } else if (!/^\d+(?:\.\d{1,2})?$/.test(String(amount)) || !Number.isSafeInteger(Math.round(Number(amount)*100))) {
    throw invalidStandby('Проверьте сумму выплаты мастеру на подхвате.');
  }
};

module.exports={scopeStandbyCompensation,preserveStandbyCompensation,canViewStandbyCompensation,validateStandbyTerms};
