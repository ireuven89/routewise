import axios from 'axios';

const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8080';

const apiClient = axios.create({
    baseURL: API_BASE_URL,
    headers: {
        'Content-Type': 'application/json',
    },
});

// Add auth token to requests
apiClient.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
    },
    (error) => {
        return Promise.reject(error);
    }
);

// Handle 401 errors (token expired)
apiClient.interceptors.response.use(
    (response) => response,
    (error) => {
        // A 401 from the login form means a wrong password: let the page show that instead of
        // reloading it.
        const isLogin = error.config?.url === '/api/v1/login';
        if (error.response?.status === 401 && !isLogin) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            localStorage.removeItem('organization');
            window.location.href = '/login';
        }
        return Promise.reject(error);
    }
);

// Auth API
export const authAPI = {
    register: (data) => apiClient.post('/api/v1/register', data),
    login: (data) => apiClient.post('/api/v1/login', data),
    getCurrentUser: () => apiClient.get('/api/v1/me'),
};

// Jobs API
export const jobsAPI = {
    getAll: (params) => apiClient.get('/api/v1/jobs', { params }),
    getById: (id) => apiClient.get(`/api/v1/jobs/${id}`),
    create: (data) => apiClient.post('/api/v1/jobs', data),
    update: (id, data) => apiClient.put(`/api/v1/jobs/${id}`, data),
    delete: (id) => apiClient.delete(`/api/v1/jobs/${id}`),
    assignTechnician: (id, technicianId) =>
        apiClient.patch(`/api/v1/jobs/${id}/assign`, { technician_id: technicianId }),
    updateStatus: (id, status) => apiClient.patch(`/api/v1/jobs/${id}/status`, { status }),
};

// Customers API
export const customersAPI = {
    getAll: (search) => apiClient.get('/api/v1/customers', { params: { search } }),
    getById: (id) => apiClient.get(`/api/v1/customers/${id}`),
    create: (data) => apiClient.post('/api/v1/customers', data),
    update: (id, data) => apiClient.put(`/api/v1/customers/${id}`, data),
    delete: (id) => apiClient.delete(`/api/v1/customers/${id}`),
};

// Technicians API
export const workersAPI = {
    getAll: (activeOnly) => apiClient.get('/api/v1/workers', {
        params: { active_only: activeOnly }
    }),
    getById: (id) => apiClient.get(`/api/v1/workers/${id}`),
    create: (data) => apiClient.post('/api/v1/workers', data),
    update: (id, data) => apiClient.put(`/api/v1/workers/${id}`, data),
    delete: (id) => apiClient.delete(`/api/v1/workers/${id}`),
};

// Licences, certificates and insurance. upload takes FormData; without the explicit header
// axios would turn it into JSON and drop the file.
export const credentialsAPI = {
    getAll: () => apiClient.get('/api/v1/credentials'),
    upload: (formData) => apiClient.post('/api/v1/credentials', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
    }),
    getFile: (id) => apiClient.get(`/api/v1/credentials/${id}/file`),
    delete: (id) => apiClient.delete(`/api/v1/credentials/${id}`),
};

// Service Calls API
export const serviceCallsAPI = {
    create: (data) => apiClient.post('/api/v1/service_calls', data),
};

// Public provider discovery API (no auth required)
export const providersAPI = {
    search: (lat, lng, serviceType) =>
        apiClient.get('/api/v1/public/providers', { params: { lat, lng, service_type: serviceType } }),
};

// Public smart-dispatching / service request API (no auth required)
export const serviceRequestsAPI = {
    create: (data) => apiClient.post('/api/v1/public/service-requests', data),
    getByToken: (token) => apiClient.get(`/api/v1/public/service-requests/${token}`),
    awardBid: (token, bidId) =>
        apiClient.post(`/api/v1/public/service-requests/${token}/award`, { bid_id: bidId }),
    cancel: (token) => apiClient.post(`/api/v1/public/service-requests/${token}/cancel`),
    // After the chosen provider cancelled: asks for new offers.
    reopen: (token) => apiClient.post(`/api/v1/public/service-requests/${token}/reopen`),
};

// Org-side leads/bids API (auth required)
export const leadsAPI = {
    getAll: () => apiClient.get('/api/v1/leads'),
    upsertBid: (leadId, data) => apiClient.put(`/api/v1/leads/${leadId}/bid`, data),
    getResults: () => apiClient.get('/api/v1/leads/results'),
    markSeen: (leadId) => apiClient.post(`/api/v1/leads/${leadId}/seen`),
};

// Public config API (no auth required)
export const publicConfigAPI = {
    getGoogleMaps: () => apiClient.get('/api/v1/public/config/google-maps'),
};

// Organization settings API
export const organizationAPI = {
    updateServiceArea: (data) => apiClient.put('/api/v1/organization/service-area', data),
    updateServiceOffer: (data) => apiClient.put('/api/v1/organization/service-offer', data),
};

// Payments API: customer pays the organization, RouteWise keeps a platform fee.
// Amounts are in agorot (1 ₪ = 100 agorot).
export const paymentsAPI = {
    getAll: (params) => apiClient.get('/api/v1/payments', { params }),
    getSummary: (params) => apiClient.get('/api/v1/payments/summary', { params }),
    requestForJob: (jobId, amountAgorot) =>
        apiClient.post(`/api/v1/jobs/${jobId}/payments`, amountAgorot ? { amount_agorot: amountAgorot } : {}),
    markPaid: (id, method) => apiClient.post(`/api/v1/payments/${id}/mark-paid`, { method }),
    cancel: (id) => apiClient.post(`/api/v1/payments/${id}/cancel`),
    // idempotencyKey: the same key for a retry of the same refund, so it is applied once.
    refund: (id, amountAgorot, idempotencyKey) =>
        apiClient.post(`/api/v1/payments/${id}/refund`, { amount_agorot: amountAgorot, idempotency_key: idempotencyKey }),
    // RouteWise's fee on payments the organization collected itself
    getFees: () => apiClient.get('/api/v1/payments/fees'),
    getFeeStatement: (id) => apiClient.get(`/api/v1/payments/fees/statements/${id}`),
    startFeeCheckout: (id) => apiClient.post(`/api/v1/payments/fees/statements/${id}/checkout`),
    getUnpaidJobs: () => apiClient.get('/api/v1/payments/unpaid-jobs'),
};

// Platform admin (RouteWise staff only)
export const adminAPI = {
    getDashboard: (month) => apiClient.get('/api/v1/admin/dashboard', { params: { month } }),
    listStatements: (params) => apiClient.get('/api/v1/admin/fee-statements', { params }),
    issueStatements: (month) => apiClient.post('/api/v1/admin/fee-statements/issue', { month }),
    getStatement: (id) => apiClient.get(`/api/v1/admin/fee-statements/${id}`),
    markStatementPaid: (id, reference) =>
        apiClient.post(`/api/v1/admin/fee-statements/${id}/mark-paid`, { reference: reference || '' }),
    getUnpaidJobs: () => apiClient.get('/api/v1/admin/unpaid-jobs'),
    listCredentials: (status) => apiClient.get('/api/v1/admin/credentials', { params: { status } }),
    getCredentialFile: (id) => apiClient.get(`/api/v1/admin/credentials/${id}/file`),
    approveCredential: (id) => apiClient.post(`/api/v1/admin/credentials/${id}/approve`),
    rejectCredential: (id, reason) => apiClient.post(`/api/v1/admin/credentials/${id}/reject`, { reason }),
};

// Dashboard API
export const dashboardAPI = {
    getStats: () => apiClient.get('/api/v1/dashboard/stats'),
};

export default apiClient;