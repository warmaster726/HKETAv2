import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App.js";
import { AppErrorBoundary } from "./ErrorBoundary.js";
import { isRetryableError } from "./api.js";
import { LanguageProvider } from "./i18n.js";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // ETAs are only fresh for ~30s; retry transient faults on a flaky mobile network,
      // with backoff and jitter so a recovering upstream is not hit by every client at once.
      staleTime: 15_000,
      // A 404, a region refusal or a schema mismatch will not fix themselves: only
      // timeouts, rate limits, network faults and 5xx are worth another attempt.
      retry: (failureCount, error) => failureCount < 2 && isRetryableError(error),
      retryDelay: (attempt) => Math.min(1_000 * 2 ** attempt, 8_000) + Math.random() * 250,
      refetchOnWindowFocus: true,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        {/* Inside the language provider so the fallback speaks the reader's language;
            outside everything that can throw so a render fault is a card, not a white screen. */}
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </LanguageProvider>
    </QueryClientProvider>
  </StrictMode>,
);
