import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { LeadResultsProvider } from './context/LeadResultsContext';
import PrivateRoute from './components/PrivateRoute';
import PageTitle from './components/PageTitle';
import Home from './pages/Home';
import NotFound from './pages/NotFound';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Jobs from "./pages/Jobs";
import Customers from "./pages/Customers";
import Workers from "./pages/Workers";
import FindService from "./pages/FindService";
import ServiceRequestTracking from "./pages/ServiceRequestTracking";
import Leads from "./pages/Leads";
import Payments from "./pages/Payments";
import PlatformAdmin from "./pages/PlatformAdmin";
import OrganizationSettings from "./pages/OrganizationSettings";
import './rtl.css';
import {LanguageProvider} from "./context/LanguageContext";
import { FeedbackProvider } from "./components/ui";

// Signed-in businesses skip the public home page.
const HomeRoute = () => (localStorage.getItem('token') ? <Navigate to="/dashboard" replace /> : <Home />);

function App() {
    return (
        <Router>
            <LanguageProvider>
            <PageTitle />
            <FeedbackProvider>
            <AuthProvider>
            <LeadResultsProvider>
                <Routes>
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />

                    <Route
                        path="/dashboard"
                        element={
                            <PrivateRoute>
                                <Dashboard />
                            </PrivateRoute>
                        }
                    />

                    <Route
                        path="/jobs"
                        element={
                            <PrivateRoute>
                                <Jobs />
                            </PrivateRoute>
                        }
                    />
                    <Route
                        path="/customers"
                        element={
                            <PrivateRoute>
                                <Customers />
                            </PrivateRoute>
                        }
                    />
                    <Route
                        path="/technicians"
                        element={
                            <PrivateRoute>
                                <Workers />
                            </PrivateRoute>
                        }
                    />

                    <Route
                        path="/settings"
                        element={
                            <PrivateRoute>
                                <OrganizationSettings />
                            </PrivateRoute>
                        }
                    />

                    {/* Smart dispatching: org-side leads/bids */}
                    <Route
                        path="/leads"
                        element={
                            <PrivateRoute>
                                <Leads />
                            </PrivateRoute>
                        }
                    />

                    {/* Payments: what customers paid, RouteWise's fee, and what the org keeps */}
                    <Route
                        path="/payments"
                        element={
                            <PrivateRoute>
                                <Payments />
                            </PrivateRoute>
                        }
                    />

                    {/* RouteWise staff only; the API returns 403 for everyone else */}
                    <Route
                        path="/admin"
                        element={
                            <PrivateRoute>
                                <PlatformAdmin />
                            </PrivateRoute>
                        }
                    />

                    {/* Public customer discovery page */}
                    <Route path="/find-service" element={<FindService />} />

                    {/* Public customer bid-tracking page (smart dispatching) */}
                    <Route path="/find-service/requests/:token" element={<ServiceRequestTracking />} />

                    <Route path="/" element={<HomeRoute />} />
                    <Route path="*" element={<NotFound />} />
                </Routes>
            </LeadResultsProvider>
            </AuthProvider>
            </FeedbackProvider>
            </LanguageProvider>
        </Router>
    );
}

export default App;