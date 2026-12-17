import React from "react";
import { useLocation } from "react-router-dom";
import { AlertCircle, Home, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props {
  children: React.ReactNode;
  resetKey: string;
  dashboardPath: string;
}

interface State {
  error: Error | null;
}

const ComponentBase: any = React.Component;

const isChunkLoadError = (error: Error) => {
  const text = [
    error?.name,
    error?.message,
    typeof (error as any)?.cause === "string" ? (error as any).cause : "",
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return (
    text.includes("chunkloaderror") ||
    text.includes("loading chunk") ||
    text.includes("failed to fetch dynamically imported module") ||
    text.includes("importing a module script failed") ||
    text.includes("unexpected token '<'")
  );
};

class RouteErrorBoundaryInner extends ComponentBase {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: any) {
    console.error("Route failed to render", error, info?.componentStack);
  }

  componentDidUpdate(prevProps: Props) {
    if (prevProps.resetKey !== (this.props as Props).resetKey && this.state.error) {
      this.setState({ error: null } as Partial<State>);
    }
  }

  handleReloadLatest = async () => {
    try {
      if ("serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }

      if ("caches" in window) {
        const cacheKeys = await caches.keys();
        await Promise.all(cacheKeys.map((key) => caches.delete(key)));
      }
    } catch (err) {
      console.warn("Could not fully clear cached app files", err);
    }

    const url = new URL(window.location.href);
    url.searchParams.set("__reload", String(Date.now()));
    window.location.href = url.toString();
  };

  handleReloadPage = () => {
    window.location.reload();
  };

  handleGoToDashboard = () => {
    window.location.assign((this.props as Props).dashboardPath || "/");
  };

  render() {
    const { error } = this.state;
    if (!error) return (this.props as Props).children;

    const stale = isChunkLoadError(error);

    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="rounded-full bg-amber-50 p-2 text-amber-600">
              <AlertCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-base font-bold text-slate-900">
                {stale ? "This page is out of date" : "This page could not be loaded"}
              </h1>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">
                {stale
                  ? "Your browser is using cached files from an older version. Reload to get the latest files and continue."
                  : "Something went wrong while opening this page. You can go back to the dashboard or try reloading this page."}
              </p>

              {stale ? (
                <Button onClick={() => void this.handleReloadLatest()} className="mt-4 w-full gap-2">
                  <RefreshCw className="h-4 w-4" />
                  Reload latest version
                </Button>
              ) : (
                <div className="mt-4 space-y-2">
                  <Button onClick={this.handleGoToDashboard} className="w-full gap-2">
                    <Home className="h-4 w-4" />
                    Go to dashboard
                  </Button>
                  <Button variant="outline" onClick={this.handleReloadPage} className="w-full gap-2">
                    <RefreshCw className="h-4 w-4" />
                    Reload this page
                  </Button>
                </div>
              )}

              <details className="mt-4">
                <summary className="cursor-pointer text-xs font-medium text-slate-400 hover:text-slate-600">
                  Technical details
                </summary>
                <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-[10px] text-slate-500">
                  {error?.message || String(error)}
                </pre>
              </details>
            </div>
          </div>
        </div>
      </div>
    );
  }
}

function getDashboardPath(pathname: string) {
  if (pathname.startsWith("/admin")) return "/admin";
  const segment = pathname.split("/").filter(Boolean)[0];
  const globalSegments = new Set([
    "login",
    "privacy",
    "refund-policy",
    "terms-of-service",
  ]);
  if (!segment || globalSegments.has(segment)) return "/";
  return `/${segment}/dashboard`;
}

export default function RouteErrorBoundary({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return (
    <RouteErrorBoundaryInner
      resetKey={`${location.pathname}${location.search}`}
      dashboardPath={getDashboardPath(location.pathname)}
    >
      {children}
    </RouteErrorBoundaryInner>
  );
}
