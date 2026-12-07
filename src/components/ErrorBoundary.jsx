import {Component} from "react";
import {AppIcon, Button} from "./ui/index.js";
import {reportClientError} from "../api/auditLogs.js";
import {
  buildFreshAssetUrl,
  CHUNK_RELOAD_STORAGE_KEY,
  hasChunkReloadQuery,
  isChunkLoadError,
  removeChunkReloadQuery,
} from "../utils/chunkLoadRecovery.js";

const RECOVERY_STABLE_DELAY_MS = 10_000;

const reloadWithFreshAssets = () => {
  window.location.replace(buildFreshAssetUrl(window.location.href));
};

const getSessionFlag = (key) => {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const setSessionFlag = (key, value) => {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Session storage can be blocked on mobile Safari; reloading is still safe.
  }
};

const removeSessionFlag = (key) => {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Session storage can be blocked on mobile Safari.
  }
};

function ErrorFallback({error, onReload, onRetry}) {
  return (
    <section className="app-error-boundary">
      <div className="app-error-boundary-card">
        <span className="app-error-boundary-icon" aria-hidden="true">
          <AppIcon name="alert" size="lg" />
        </span>
        <h1>Что-то пошло не так</h1>
        <p>
          CRM столкнулась с неожиданной ошибкой. Можно попробовать восстановить
          экран или перезагрузить страницу.
        </p>
        {error?.message ? (
          <pre className="app-error-boundary-details">{error.message}</pre>
        ) : null}
        <div className="app-error-boundary-actions">
          <Button
            className="secondary-button"
            leftIcon="refresh"
            variant="secondary"
            onClick={onRetry}>
            Попробовать снова
          </Button>
          <Button
            className="add-visit-button"
            variant="primary"
            onClick={onReload}>
            Перезагрузить CRM
          </Button>
        </div>
      </div>
    </section>
  );
}

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      error: null,
    };
    this.recoveryResetTimer = null;
  }

  static getDerivedStateFromError(error) {
    return {error};
  }

  componentDidMount() {
    if (!hasChunkReloadQuery(window.location.href)) {
      removeSessionFlag(CHUNK_RELOAD_STORAGE_KEY);
      return;
    }

    // Keep the guard during startup so a genuinely broken deployment cannot
    // enter a reload loop. Once the new app stays mounted, allow recovery from
    // a later deployment in the same long-lived tab.
    this.recoveryResetTimer = window.setTimeout(() => {
      removeSessionFlag(CHUNK_RELOAD_STORAGE_KEY);
      window.history.replaceState(
        window.history.state,
        "",
        removeChunkReloadQuery(window.location.href),
      );
    }, RECOVERY_STABLE_DELAY_MS);
  }

  componentWillUnmount() {
    if (this.recoveryResetTimer) {
      window.clearTimeout(this.recoveryResetTimer);
    }
  }

  componentDidCatch(error, errorInfo) {
    console.error("CRM ErrorBoundary caught an error", error, errorInfo);
    void reportClientError(error, {componentStack: errorInfo?.componentStack});

    if (
      isChunkLoadError(error) &&
      getSessionFlag(CHUNK_RELOAD_STORAGE_KEY) !== "true"
    ) {
      setSessionFlag(CHUNK_RELOAD_STORAGE_KEY, "true");
      reloadWithFreshAssets();
    }
  }

  handleRetry = () => {
    if (isChunkLoadError(this.state.error)) {
      reloadWithFreshAssets();
      return;
    }
    this.setState({error: null});
  };

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      return (
        <ErrorFallback
          error={this.state.error}
          onReload={this.handleReload}
          onRetry={this.handleRetry}
        />
      );
    }

    return this.props.children;
  }
}
