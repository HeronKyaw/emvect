import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/styles/globals.css";
import { App } from "@/App";
import { AppErrorBoundary } from "@/components/ui/error-boundary";
import { toast } from "@/components/ui/toast";
import { installGlobalErrorLogging } from "@/lib/debugLog";

installGlobalErrorLogging((title, description) => {
  toast.error(title, description);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
