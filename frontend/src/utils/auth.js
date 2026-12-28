// What went wrong with a sign-in or sign-up request, as a translation key.
export const authErrorKey = (err) => {
    if (!err?.response) return 'auth.errors.network';
    if (err.response.status === 401) return 'auth.errors.invalidCredentials';
    // The API currently answers 500 with this message instead of a 409.
    if (err.response.status === 409 || /already registered/i.test(err.response.data?.error || '')) return 'auth.errors.emailTaken';
    return 'auth.errors.generic';
};

export const isEmail = (value) => /^\S+@\S+\.\S+$/.test(String(value).trim());

// Keeps the session and opens the app with a full load, so every context starts signed in.
export const startSession = (data) => {
    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    if (data.organization) {
        localStorage.setItem('organization', JSON.stringify(data.organization));
    }
    window.location.href = '/dashboard';
};
