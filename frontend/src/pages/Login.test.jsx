import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import Login from './Login';
import { LanguageProvider } from '../context/LanguageContext';
import { authAPI } from '../api/client';

jest.mock('../api/client', () => ({ authAPI: { login: jest.fn() } }));

const renderLogin = () => render(<MemoryRouter><LanguageProvider><Login /></LanguageProvider></MemoryRouter>);

const signIn = async () => {
    await userEvent.type(screen.getByLabelText('Email'), 'dana@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'secret1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
};

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
});

describe('Login', () => {
    it('points at the empty fields instead of calling the API', async () => {
        renderLogin();
        await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

        expect(screen.getByText('Enter your email address')).toBeInTheDocument();
        expect(screen.getByText('Enter your password')).toBeInTheDocument();
        expect(authAPI.login).not.toHaveBeenCalled();
    });

    it.each([
        ['a wrong password', { response: { status: 401 } }, /email or password is incorrect/],
        ['no connection', new Error('Network Error'), /could not reach the server/],
        ['a server error', { response: { status: 500, data: { error: 'Login failed' } } }, 'Something went wrong. Please try again.'],
    ])('explains %s and lets the user retry', async (_name, err, message) => {
        authAPI.login.mockRejectedValue(err);
        renderLogin();
        await signIn();

        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Sign in' })).not.toBeDisabled();
        expect(screen.getByLabelText('Email')).toHaveValue('dana@example.com');
    });

    it('can show the typed password', async () => {
        renderLogin();
        expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
        await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
        expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    });
});
