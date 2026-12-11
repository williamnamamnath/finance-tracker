import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import Dashboard from "./pages/Dashboard";
import Income from "./pages/Income";
import Expenses from "./pages/Expenses";
import BudgetPage from "./pages/Budget";
import Calendar from "./pages/Calendar";
import Upcoming from "./pages/Upcoming";
import PastTransactions from "./pages/PastTransactions";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";
import Sidebar from "./components/Sidebar";
import "./styles.css";

function HomeOrDashboard() {
  return localStorage.getItem("token") ? <Navigate to="/dashboard" replace /> : <Home />;
}

function App() {
  return (
    <BrowserRouter>
      <Navbar />
      <div className="flex">
        <Sidebar />
        <main className="flex-1">
          <Routes>
            <Route path="/" element={<HomeOrDashboard />} />
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/income" element={<Income />} />
            <Route path="/expenses" element={<Expenses />} />
            <Route path="/budget" element={<BudgetPage />} />
            <Route path="/calendar" element={<Calendar />} />
            <Route path="/upcoming" element={<Upcoming />} />
            <Route path="/past-transactions" element={<PastTransactions />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <Footer />
    </BrowserRouter>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
