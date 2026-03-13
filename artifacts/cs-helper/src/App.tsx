import { Switch, Route, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Layout } from "@/components/layout";
import { Toaster, ToastProvider } from "@/components/ui";

// Pages
import Dashboard from "@/pages/dashboard";
import HistoryPage from "@/pages/history";
import SlackSearchPage from "@/pages/slack-search";
import InquiryDetail from "@/pages/inquiry-detail";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 1000 * 60 * 5, // 5 minutes
    }
  }
});

function Router() {
  return (
    <Switch>
      <Route path="/" component={Dashboard} />
      <Route path="/history" component={HistoryPage} />
      <Route path="/slack" component={SlackSearchPage} />
      <Route path="/inquiries/:id" component={InquiryDetail} />
      <Route>
        <div className="flex flex-col items-center justify-center min-h-[50vh] text-center">
          <h1 className="text-4xl font-display font-bold text-slate-900 mb-4">404</h1>
          <p className="text-slate-500">요청하신 페이지를 찾을 수 없습니다.</p>
        </div>
      </Route>
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Layout>
            <Router />
          </Layout>
          <Toaster />
        </WouterRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

export default App;
