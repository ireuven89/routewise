import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { format, subMonths } from 'date-fns';

import PlatformAdmin from './PlatformAdmin';
import { LanguageProvider } from '../context/LanguageContext';
import { adminAPI } from '../api/client';

jest.mock('../api/client', () => ({
    adminAPI: {
        listStatements: jest.fn(),
        issueStatements: jest.fn(),
        getStatement: jest.fn(),
        markStatementPaid: jest.fn(),
        getUnpaidJobs: jest.fn(),
        listCredentials: jest.fn(),
    },
}));

// Layout pulls in Navbar/AuthContext; it isn't what these tests are about.
jest.mock('../components/Layout', () => ({ children }) => <div>{children}</div>);

// The dashboard tab has its own tests.
jest.mock('../components/AdminDashboard', () => () => <div data-testid="admin-dashboard" />);

const renderPage = () => {
    const view = render(<LanguageProvider><PlatformAdmin /></LanguageProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Billing and reviews|חיובים ובדיקות/ }));
    return view;
};

const makeStatement = (overrides = {}) => ({
    id: 4,
    organization_id: 10,
    organization_name: 'Acme Plumbing',
    month: '2026-11',
    currency: 'ILS',
    collected_agorot: 200000,
    fee_agorot: 10000,
    status: 'open',
    paid_at: null,
    paid_reference: null,
    ...overrides,
});

const apiError = (status, message) => ({ response: { status, data: { error: message } } });

const previousMonth = () => format(subMonths(new Date(), 1), 'yyyy-MM');

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    window.alert = jest.fn();
    window.prompt = jest.fn();
    adminAPI.listStatements.mockResolvedValue({ data: [makeStatement()] });
    adminAPI.listCredentials.mockResolvedValue({ data: { credentials: [] } });
    adminAPI.getUnpaidJobs.mockResolvedValue({ data: { after_days: 7, jobs: [] } });
});

describe('PlatformAdmin — tabs', () => {
    it('opens on the dashboard and switches to billing', async () => {
        render(<LanguageProvider><PlatformAdmin /></LanguageProvider>);
        expect(screen.getByTestId('admin-dashboard')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Issue statements' })).not.toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Billing and reviews' }));
        expect(screen.queryByTestId('admin-dashboard')).not.toBeInTheDocument();
        expect(await screen.findByTestId('admin-statement-4')).toBeInTheDocument();
    });
});

// ─── loading and filtering ──────────────────────────────────────────────────

describe('PlatformAdmin — statements list', () => {
    it('loads open statements by default and shows them', async () => {
        renderPage();

        const row = await screen.findByTestId('admin-statement-4');
        expect(adminAPI.listStatements).toHaveBeenCalledWith({ status: 'open' });
        expect(row).toHaveTextContent('Acme Plumbing');
        expect(row).toHaveTextContent('11/2026');
        expect(row).toHaveTextContent('₪2,000');
        expect(row).toHaveTextContent('₪100');
        expect(row).toHaveTextContent('Open');
        expect(within(row).getByRole('button', { name: 'Mark received' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Platform admin' })).toBeInTheDocument();
    });

    it('reloads with the chosen status, and without one for "All"', async () => {
        renderPage();
        await screen.findByTestId('admin-statement-4');

        userEvent.selectOptions(screen.getByLabelText('Status'), 'paid');
        await waitFor(() => expect(adminAPI.listStatements).toHaveBeenLastCalledWith({ status: 'paid' }));

        userEvent.selectOptions(screen.getByLabelText('Status'), '');
        await waitFor(() => expect(adminAPI.listStatements).toHaveBeenLastCalledWith({ status: undefined }));
    });

    it('shows a paid statement with its reference and no "Mark received"', async () => {
        adminAPI.listStatements.mockResolvedValue({
            data: [makeStatement({ status: 'paid', paid_reference: 'TRX-9' })],
        });
        renderPage();

        const row = await screen.findByTestId('admin-statement-4');
        expect(row).toHaveTextContent('Paid');
        expect(row).toHaveTextContent('Reference: TRX-9');
        expect(within(row).queryByRole('button', { name: 'Mark received' })).not.toBeInTheDocument();
    });

    it('shows the empty state', async () => {
        adminAPI.listStatements.mockResolvedValue({ data: [] });
        renderPage();
        expect(await screen.findByText('No statements')).toBeInTheDocument();
    });

    it('treats a null list as empty', async () => {
        adminAPI.listStatements.mockResolvedValue({ data: null });
        renderPage();
        expect(await screen.findByText('No statements')).toBeInTheDocument();
    });

    it('shows the forbidden message on 403', async () => {
        adminAPI.listStatements.mockRejectedValue(apiError(403, 'Platform admins only'));
        renderPage();

        expect(await screen.findByText('This page is for RouteWise staff only.')).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Platform admin' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Issue statements' })).not.toBeInTheDocument();
    });

    it('shows a load error for other failures', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        adminAPI.listStatements.mockRejectedValue(apiError(500, 'Billing request failed'));
        renderPage();

        expect(await screen.findByText('Failed to load')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Platform admin' })).toBeInTheDocument();
        console.error.mockRestore();
    });

    it('shows the unpaid jobs of every provider, with a provider column', async () => {
        adminAPI.getUnpaidJobs.mockResolvedValue({
            data: {
                after_days: 7,
                jobs: [{ job_id: 8, organization_name: 'Cool AC', title: 'Install', customer_name: 'Yossi',
                    price_agorot: 30000, completed_at: '2026-12-01T10:00:00', payment_status: null }],
            },
        });
        renderPage();

        const row = await screen.findByTestId('unpaid-job-8');
        expect(row).toHaveTextContent('Cool AC');
        expect(row).toHaveTextContent('Not requested');
        expect(screen.getByText('Completed jobs with no payment — all providers')).toBeInTheDocument();
        expect(adminAPI.getUnpaidJobs).toHaveBeenCalledTimes(1);
    });
});

// ─── issuing statements ─────────────────────────────────────────────────────

describe('PlatformAdmin — issuing statements', () => {
    it('defaults the month to the previous month', async () => {
        renderPage();
        await screen.findByTestId('admin-statement-4');
        expect(screen.getByLabelText('Month')).toHaveValue(previousMonth());
    });

    it('defaults to December of last year in January', async () => {
        jest.useFakeTimers('modern');
        jest.setSystemTime(new Date(2027, 0, 15, 12, 0, 0));
        try {
            renderPage();
            expect(screen.getByLabelText('Month')).toHaveValue('2026-12');
        } finally {
            jest.useRealTimers();
        }
        await screen.findByTestId('admin-statement-4');
    });

    it('issues for the chosen month, shows the count and reloads', async () => {
        adminAPI.issueStatements.mockResolvedValue({ data: { issued: [{ id: 1 }, { id: 2 }, { id: 3 }] } });
        renderPage();
        await screen.findByTestId('admin-statement-4');

        fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2026-10' } });
        userEvent.click(screen.getByRole('button', { name: 'Issue statements' }));

        await waitFor(() => expect(adminAPI.issueStatements).toHaveBeenCalledWith('2026-10'));
        expect(await screen.findByTestId('issue-notice')).toHaveTextContent('3 statements issued');
        await waitFor(() => expect(adminAPI.listStatements).toHaveBeenCalledTimes(2));
        expect(window.alert).not.toHaveBeenCalled();
    });

    it('reports zero when everyone was already billed', async () => {
        adminAPI.issueStatements.mockResolvedValue({ data: { issued: [] } });
        renderPage();
        await screen.findByTestId('admin-statement-4');

        userEvent.click(screen.getByRole('button', { name: 'Issue statements' }));
        expect(await screen.findByTestId('issue-notice')).toHaveTextContent('0 statements issued');
    });

    it('disables the button without a month', async () => {
        renderPage();
        await screen.findByTestId('admin-statement-4');

        fireEvent.change(screen.getByLabelText('Month'), { target: { value: '' } });
        expect(screen.getByRole('button', { name: 'Issue statements' })).toBeDisabled();
    });

    it.each([
        ['the month has not ended', 'Statements can only be issued for a month that has ended', 'Statements can only be issued for a month that has ended'],
        ['any other error', 'Billing request failed', 'Action failed'],
    ])('alerts when %s', async (_name, apiMessage, shown) => {
        adminAPI.issueStatements.mockRejectedValue(apiError(400, apiMessage));
        renderPage();
        await screen.findByTestId('admin-statement-4');

        userEvent.click(screen.getByRole('button', { name: 'Issue statements' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith(shown));
        expect(screen.queryByTestId('issue-notice')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Issue statements' })).not.toBeDisabled();
    });

    it('alerts in Hebrew by default when the month has not ended', async () => {
        localStorage.removeItem('language');
        adminAPI.issueStatements.mockRejectedValue(apiError(400, 'Statements can only be issued for a month that has ended'));
        renderPage();
        await screen.findByTestId('admin-statement-4');

        userEvent.click(screen.getByRole('button', { name: 'הפק דוחות' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('אפשר להפיק דוחות רק לחודש שהסתיים'));
    });
});

// ─── marking a statement received ───────────────────────────────────────────

describe('PlatformAdmin — mark received', () => {
    const clickMarkReceived = async () => {
        const row = await screen.findByTestId('admin-statement-4');
        userEvent.click(within(row).getByRole('button', { name: 'Mark received' }));
    };

    it('records the trimmed reference and reloads', async () => {
        window.prompt.mockReturnValue('  TRX-123  ');
        adminAPI.markStatementPaid.mockResolvedValue({ data: makeStatement({ status: 'paid' }) });
        renderPage();

        await clickMarkReceived();

        expect(window.prompt).toHaveBeenCalledWith('Payment reference (transfer number, Bit confirmation) — optional', '');
        await waitFor(() => expect(adminAPI.markStatementPaid).toHaveBeenCalledWith(4, 'TRX-123'));
        await waitFor(() => expect(adminAPI.listStatements).toHaveBeenCalledTimes(2));
    });

    it('allows an empty reference', async () => {
        window.prompt.mockReturnValue('');
        adminAPI.markStatementPaid.mockResolvedValue({ data: {} });
        renderPage();

        await clickMarkReceived();

        await waitFor(() => expect(adminAPI.markStatementPaid).toHaveBeenCalledWith(4, ''));
    });

    it('does nothing when the prompt is cancelled', async () => {
        window.prompt.mockReturnValue(null);
        renderPage();

        await clickMarkReceived();

        expect(adminAPI.markStatementPaid).not.toHaveBeenCalled();
        expect(adminAPI.listStatements).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['already paid', apiError(409, 'Fee statement is already paid'), 'This statement is already marked paid'],
        ['any other error', apiError(500, 'Billing request failed'), 'Action failed'],
        ['a network error', new Error('Network Error'), 'Action failed'],
    ])('alerts when %s', async (_name, err, shown) => {
        window.prompt.mockReturnValue('x');
        adminAPI.markStatementPaid.mockRejectedValue(err);
        renderPage();

        await clickMarkReceived();

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith(shown));
    });
});

// ─── statement details ──────────────────────────────────────────────────────

describe('PlatformAdmin — details', () => {
    it('toggles the statement lines', async () => {
        adminAPI.getStatement.mockResolvedValue({
            data: {
                ...makeStatement(),
                lines: [{ id: 1, kind: 'charge', job_title: 'Fix boiler', customer_name: 'Dana', method: 'cash',
                    occurred_at: '2026-11-10T10:00:00', amount_agorot: 45050, fee_agorot: 2253 }],
            },
        });
        renderPage();
        const row = await screen.findByTestId('admin-statement-4');

        userEvent.click(within(row).getByRole('button', { name: 'Details' }));

        expect(await screen.findByTestId('statement-lines-4')).toHaveTextContent('Fix boiler');
        expect(adminAPI.getStatement).toHaveBeenCalledWith(4);

        userEvent.click(within(row).getByRole('button', { name: 'Hide' }));
        expect(screen.queryByTestId('statement-lines-4')).not.toBeInTheDocument();
    });

    it('alerts when the statement fails to load', async () => {
        adminAPI.getStatement.mockRejectedValue(apiError(404, 'Fee statement not found'));
        renderPage();
        const row = await screen.findByTestId('admin-statement-4');

        userEvent.click(within(row).getByRole('button', { name: 'Details' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Action failed'));
        expect(screen.queryByTestId('statement-lines-4')).not.toBeInTheDocument();
    });
});

// ─── Hebrew ─────────────────────────────────────────────────────────────────

describe('PlatformAdmin — Hebrew', () => {
    it('is in Hebrew by default', async () => {
        localStorage.removeItem('language');
        renderPage();

        const row = await screen.findByTestId('admin-statement-4');
        expect(screen.getByRole('heading', { name: 'ניהול פלטפורמה' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'הפק דוחות' })).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'סמן שהתקבל' })).toBeInTheDocument();
        expect(within(row).getByText('פתוח')).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'נותן שירות' })).toBeInTheDocument();
    });

    it('shows the Hebrew forbidden message', async () => {
        localStorage.removeItem('language');
        adminAPI.listStatements.mockRejectedValue(apiError(403, 'Platform admins only'));
        renderPage();
        expect(await screen.findByText('הדף הזה מיועד לצוות RouteWise בלבד.')).toBeInTheDocument();
    });
});
