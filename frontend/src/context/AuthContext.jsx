import React, { createContext, useState, useContext, useEffect, useCallback } from 'react';
import { authAPI } from '../api/client';

const AuthContext = createContext(null);

const readJSON = (key) => {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
};

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [organization, setOrganization] = useState(null);
    const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
    const [loading, setLoading] = useState(true);

    const storeSession = (token, nextUser, nextOrg) => {
        if (token) localStorage.setItem('token', token);
        if (nextUser) {
            localStorage.setItem('user', JSON.stringify(nextUser));
            setUser(nextUser);
        }
        if (nextOrg) {
            localStorage.setItem('organization', JSON.stringify(nextOrg));
            setOrganization(nextOrg);
        }
    };

    // Reloads the user, organization and admin flag from GET /me. Call after anything that
    // changes the organization (Settings saves).
    const refreshProfile = useCallback(async () => {
        if (!localStorage.getItem('token') || typeof authAPI?.getCurrentUser !== 'function') return null;
        try {
            const res = await Promise.resolve(authAPI.getCurrentUser());
            const data = res?.data;
            if (!data) return null;
            storeSession(null, data.user, data.organization);
            setIsPlatformAdmin(!!data.is_platform_admin);
            return data;
        } catch {
            return null;
        }
    }, []);

    useEffect(() => {
        const token = localStorage.getItem('token');
        if (token) {
            const savedUser = readJSON('user');
            const savedOrg = readJSON('organization');
            if (savedUser) setUser(savedUser);
            if (savedOrg) setOrganization(savedOrg);
            refreshProfile();
        }
        setLoading(false);
    }, [refreshProfile]);

    const login = async (email, password) => {
        try {
            const response = await authAPI.login({ email, password });
            const { token, user: u, organization: org } = response.data;
            storeSession(token, u, org);
            refreshProfile();
            return { success: true };
        } catch (error) {
            return { success: false, error: error.response?.data?.error || 'Login failed' };
        }
    };

    const register = async (data) => {
        try {
            const response = await authAPI.register(data);
            const { token, user: u, organization: org } = response.data;
            storeSession(token, u, org);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.response?.data?.error || 'Registration failed' };
        }
    };

    const logout = () => {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        localStorage.removeItem('organization');
        setUser(null);
        setOrganization(null);
        setIsPlatformAdmin(false);
    };

    return (
        <AuthContext.Provider value={{ user, organization, isPlatformAdmin, refreshProfile, login, register, logout, loading }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
};
