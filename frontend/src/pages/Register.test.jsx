import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import Register from './Register';
import { LanguageProvider } from '../context/LanguageContext';
import { authAPI } from '../api/client';

jest.mock('../api/client', () => ({ authAPI: { register: jest.fn() } }));

const fillForm = () => {
    userEvent.click(screen.getByRole('button', { name: 'Plumbing' }));
    userEvent.type(screen.getByLabelText('Company Name'), 'Acme');
    userEvent.type(screen.getByLabelText('Your Name'), 'Dana');
    userEvent.type(screen.getByLabelText('Phone Number'), '050-123-4567');
    userEvent.type(screen.getByLabelText('Email'), 'dana@example.com');
    userEvent.type(screen.getByLabelText('Password'), 'secret1');
    userEvent.type(screen.getByLabelText('Repeat password'), 'secret1');
};

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    render(<MemoryRouter><LanguageProvider><Register /></LanguageProvider></MemoryRouter>);
});

describe('Register', () => {
    it('marks every missing field at once and does not call the API', () => {
        userEvent.click(screen.getByRole('button', { name: 'Create account' }));
        ['Please select your industry', 'Enter your company name', 'Enter your name', 'Enter a phone number',
            'Enter your email address', 'Enter your password'].forEach((message) =>
            expect(screen.getByText(message)).toBeInTheDocument());
        expect(authAPI.register).not.toHaveBeenCalled();
    });

    it.each([
        ['409', { status: 409, data: {} }],
        ['the message the API sends today', { status: 500, data: { error: 'email already registered' } }],
    ])('says the email is taken (%s)', async (_name, response) => {
        authAPI.register.mockRejectedValue({ response });
        fillForm();
        userEvent.click(screen.getByRole('button', { name: 'Create account' }));

        expect(await screen.findByText(/already an account with this email/)).toBeInTheDocument();
        await waitFor(() => expect(authAPI.register).toHaveBeenCalledWith({
            name: 'Dana', phone: '+972501234567', company_name: 'Acme', email: 'dana@example.com', password: 'secret1', industry: 'plumbing',
        }));
    });
});
