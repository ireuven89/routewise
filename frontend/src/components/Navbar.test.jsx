import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import Navbar from './Navbar';
import { LanguageProvider } from '../context/LanguageContext';
import { authAPI } from '../api/client';

jest.mock('../api/client', () => ({
    authAPI: { getCurrentUser: jest.fn() },
}));

jest.mock('../context/AuthContext', () => ({
    useAuth: () => ({ user: { company_name: 'Acme' }, organization: { industry: 'hvac', name: 'Acme' }, logout: jest.fn() }),
}));

const renderNavbar = () =>
    render(
        <MemoryRouter>
            <LanguageProvider><Navbar /></LanguageProvider>
        </MemoryRouter>
    );

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
});

describe('Navbar — platform admin link', () => {
    it('shows the Admin link when /me says the user is a platform admin', async () => {
        localStorage.setItem('token', 'tok');
        authAPI.getCurrentUser.mockResolvedValue({ data: { is_platform_admin: true } });
        renderNavbar();

        const link = await screen.findByRole('link', { name: 'Admin' });
        expect(link).toHaveAttribute('href', '/admin');
        expect(authAPI.getCurrentUser).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['is_platform_admin is false', { data: { is_platform_admin: false } }],
        ['the flag is missing (older API)', { data: { user: {} } }],
        ['the response has no data', {}],
    ])('hides the Admin link when %s', async (_name, response) => {
        localStorage.setItem('token', 'tok');
        authAPI.getCurrentUser.mockResolvedValue(response);
        renderNavbar();

        await waitFor(() => expect(authAPI.getCurrentUser).toHaveBeenCalled());
        // let the resolved promise settle
        await screen.findByRole('link', { name: 'Payments' });
        expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    });

    it('hides the Admin link when /me fails', async () => {
        localStorage.setItem('token', 'tok');
        authAPI.getCurrentUser.mockRejectedValue(new Error('401'));
        renderNavbar();

        await waitFor(() => expect(authAPI.getCurrentUser).toHaveBeenCalled());
        expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    });

    it('does not call /me without a token', () => {
        renderNavbar();
        expect(authAPI.getCurrentUser).not.toHaveBeenCalled();
        expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    });

    it('labels the link in Hebrew by default', async () => {
        localStorage.removeItem('language');
        localStorage.setItem('token', 'tok');
        authAPI.getCurrentUser.mockResolvedValue({ data: { is_platform_admin: true } });
        renderNavbar();

        expect(await screen.findByRole('link', { name: 'ניהול' })).toHaveAttribute('href', '/admin');
    });
});
