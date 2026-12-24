import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { format } from 'date-fns';

import Payments from './Payments';
import { LanguageProvider } from '../context/LanguageContext';
import { paymentsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    paymentsAPI: {
        getAll: jest.fn(),
        getSummary: jest.fn(),
        markPaid: jest.fn(),
        cancel: jest.fn(),
        refund: jest.fn(),
        getFees: jest.fn(),
        getFeeStatement: jest.fn(),
        getUnpaidJobs: jest.fn(),
    },
}));

// Layout pulls in Navbar/AuthContext; it isn't what these tests are about.
jest.mock('../components/Layout', () => ({ children }) => <div>{children}</div>);

const renderPage = () => render(<LanguageProvider><Payments /></LanguageProvider>);

const makePayment = (overrides = {}) => ({
    id: 1,
    job_id: 5,
    job_title: 'Fix boiler',
    customer_name: 'Dana',
    amount_agorot: 10000,
    refunded_agorot: 0,
    platform_fee_bps: 500,
    platform_fee_agorot: 500,
    provider_net_agorot: 9500,
    status: 'pending',
    method: null,
    collected_via: null,
    payment_url: null,
    paid_at: null,
    created_at: '2026-12-10T10:00:00',
    ...overrides,
});

const makeSummary = (overrides = {}) => ({
    currency: 'ILS',
    collected_agorot: 20000,
    platform_fee_agorot: 1000,
    fee_collected_agorot: 500,
    fee_owed_agorot: 500,
    provider_net_agorot: 19000,
    pending_agorot: 10000,
    pending_count: 1,
    paid_count: 2,
    ...overrides,
});

const mockLoad = (payments = [makePayment()], summary = makeSummary()) => {
    paymentsAPI.getAll.mockResolvedValue({ data: payments });
    paymentsAPI.getSummary.mockResolvedValue({ data: summary });
};

// The fees and unpaid-jobs panels load on their own; by default nothing is billed or flagged.
beforeEach(() => {
    paymentsAPI.getFees.mockResolvedValue({
        data: { currency: 'ILS', statements: [], open_fee_agorot: 0, unbilled_fee_agorot: 0, payment_instructions: '' },
    });
    paymentsAPI.getUnpaidJobs.mockResolvedValue({ data: { after_days: 7, jobs: [] } });
});

const now = new Date();
const expectedFrom = format(new Date(now.getFullYear(), now.getMonth(), 1), 'yyyy-MM-dd');
const expectedTo = format(now, 'yyyy-MM-dd');

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    window.alert = jest.fn();
    window.confirm = jest.fn();
    window.prompt = jest.fn();
});

describe('Payments page — loading', () => {
    it('loads this month by default and passes the range to both calls', async () => {
        mockLoad();
        renderPage();

        expect(await screen.findByTestId('payment-row-1')).toBeInTheDocument();
        expect(paymentsAPI.getAll).toHaveBeenCalledWith({ from: expectedFrom, to: expectedTo, status: undefined });
        expect(paymentsAPI.getSummary).toHaveBeenCalledWith({ from: expectedFrom, to: expectedTo });
    });

    it('shows the summary cards', async () => {
        mockLoad();
        renderPage();

        expect(await screen.findByTestId('summary-collected')).toHaveTextContent('Collected₪2002 paid');
        expect(screen.getByTestId('summary-net')).toHaveTextContent('You keep₪190');
        expect(screen.getByTestId('summary-fee')).toHaveTextContent('RouteWise fee₪10₪5 to be billed (payments you collected)');
        expect(screen.getByTestId('summary-pending')).toHaveTextContent('Awaiting payment₪1001 open requests');
    });

    it('hides the fee-owed hint when nothing is owed', async () => {
        mockLoad([makePayment()], makeSummary({ fee_owed_agorot: 0 }));
        renderPage();

        const fee = await screen.findByTestId('summary-fee');
        expect(fee).toHaveTextContent('RouteWise fee₪10');
        expect(fee).not.toHaveTextContent(/to be billed/);
    });

    it('renders a row with amount, fee percentage and net', async () => {
        mockLoad([makePayment({ payment_url: 'https://pay.example/1' })]);
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        expect(row).toHaveTextContent('Fix boiler');
        expect(row).toHaveTextContent('Dana');
        expect(row).toHaveTextContent('10/12/2026');
        expect(row).toHaveTextContent('₪100');
        expect(row).toHaveTextContent('₪5 (5%)');
        expect(row).toHaveTextContent('₪95');
        expect(within(row).getByRole('link', { name: 'Payment link' })).toHaveAttribute('href', 'https://pay.example/1');
        expect(within(row).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'Cancel request' })).toBeInTheDocument();
        expect(within(row).queryByRole('button', { name: 'Refund' })).not.toBeInTheDocument();
    });

    it('falls back to the job id and shows the direct-collection note on paid rows', async () => {
        mockLoad([makePayment({
            job_title: '', status: 'paid', method: 'cash', collected_via: 'direct', paid_at: '2026-12-12T09:00:00',
        })]);
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        expect(row).toHaveTextContent('#5');
        // The row shows the requested date (what the period filter uses), not the paid date.
        expect(row).toHaveTextContent('10/12/2026');
        expect(row).not.toHaveTextContent('12/12/2026');
        expect(row).toHaveTextContent('Collected by you — fee billed monthly');
        expect(within(row).getByRole('button', { name: 'Refund' })).toBeInTheDocument();
        expect(within(row).queryByRole('button', { name: 'Mark paid' })).not.toBeInTheDocument();
    });

    it('shows no actions on cancelled rows', async () => {
        mockLoad([makePayment({ status: 'cancelled' })]);
        renderPage();
        const row = await screen.findByTestId('payment-row-1');
        expect(within(row).queryByRole('button')).not.toBeInTheDocument();
    });

    it('shows the empty state', async () => {
        mockLoad([]);
        renderPage();
        expect(await screen.findByText('No payments in this period')).toBeInTheDocument();
        expect(screen.getByText('Request a payment from a completed job on the Jobs page.')).toBeInTheDocument();
    });

    it('treats a null list as empty', async () => {
        paymentsAPI.getAll.mockResolvedValue({ data: null });
        paymentsAPI.getSummary.mockResolvedValue({ data: makeSummary() });
        renderPage();
        expect(await screen.findByText('No payments in this period')).toBeInTheDocument();
    });

    it('shows an error when loading fails', async () => {
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        paymentsAPI.getAll.mockRejectedValue(new Error('network'));
        paymentsAPI.getSummary.mockResolvedValue({ data: makeSummary() });
        renderPage();

        expect(await screen.findByText('Failed to load payments')).toBeInTheDocument();
        expect(screen.queryByText('Loading payments…')).not.toBeInTheDocument();
        expect(consoleError).toHaveBeenCalledWith('Failed to load payments:', expect.any(Error));
        consoleError.mockRestore();
    });

    it('reloads with the status filter and changed dates', async () => {
        mockLoad();
        renderPage();
        await screen.findByTestId('payment-row-1');

        userEvent.selectOptions(screen.getByLabelText('Status'), 'paid');
        await waitFor(() =>
            expect(paymentsAPI.getAll).toHaveBeenLastCalledWith({ from: expectedFrom, to: expectedTo, status: 'paid' })
        );

        fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-01-01' } });
        await waitFor(() =>
            expect(paymentsAPI.getSummary).toHaveBeenLastCalledWith({ from: '2026-01-01', to: expectedTo })
        );

        fireEvent.change(screen.getByLabelText('To'), { target: { value: '' } });
        await waitFor(() =>
            expect(paymentsAPI.getSummary).toHaveBeenLastCalledWith({ from: '2026-01-01', to: undefined })
        );
    });
});

describe('Payments page — actions', () => {
    it('cancels a pending request after confirmation and reloads', async () => {
        mockLoad();
        paymentsAPI.cancel.mockResolvedValue({});
        window.confirm.mockReturnValue(true);
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        userEvent.click(within(row).getByRole('button', { name: 'Cancel request' }));

        expect(window.confirm).toHaveBeenCalledWith('Cancel this payment request?');
        await waitFor(() => expect(paymentsAPI.cancel).toHaveBeenCalledWith(1));
        await waitFor(() => expect(paymentsAPI.getAll).toHaveBeenCalledTimes(2));
    });

    it('does nothing when the cancel confirmation is declined', async () => {
        mockLoad();
        window.confirm.mockReturnValue(false);
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        userEvent.click(within(row).getByRole('button', { name: 'Cancel request' }));

        expect(paymentsAPI.cancel).not.toHaveBeenCalled();
        expect(paymentsAPI.getAll).toHaveBeenCalledTimes(1);
    });

    it('alerts when cancelling fails', async () => {
        mockLoad();
        paymentsAPI.cancel.mockRejectedValue({ response: { data: { error: 'Payment status does not allow this' } } });
        window.confirm.mockReturnValue(true);
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        userEvent.click(within(row).getByRole('button', { name: 'Cancel request' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith('This payment can no longer be changed that way'));
    });

    it('marks a pending payment paid and reloads', async () => {
        mockLoad();
        paymentsAPI.markPaid.mockResolvedValue({});
        renderPage();

        const row = await screen.findByTestId('payment-row-1');
        userEvent.click(within(row).getByRole('button', { name: 'Mark paid' }));
        userEvent.click(within(row).getByRole('button', { name: 'Confirm' }));

        await waitFor(() => expect(paymentsAPI.markPaid).toHaveBeenCalledWith(1, 'bit'));
        await waitFor(() => expect(paymentsAPI.getAll).toHaveBeenCalledTimes(2));
    });

    describe('refund', () => {
        const paid = makePayment({ status: 'paid', method: 'bit', collected_via: 'gateway', refunded_agorot: 4000 });

        const clickRefund = async () => {
            const row = await screen.findByTestId('payment-row-1');
            userEvent.click(within(row).getByRole('button', { name: 'Refund' }));
        };

        it('prompts with what is left, defaulting to it, and refunds in agorot', async () => {
            mockLoad([paid]);
            paymentsAPI.refund.mockResolvedValue({});
            window.prompt.mockReturnValue('25.5');
            renderPage();
            await clickRefund();

            expect(window.prompt).toHaveBeenCalledWith('Amount to refund (₪), up to ₪60', '60');
            await waitFor(() => expect(paymentsAPI.refund).toHaveBeenCalledWith(1, 2550, expect.any(String)));
            await waitFor(() => expect(paymentsAPI.getAll).toHaveBeenCalledTimes(2));
        });

        it('allows refunding exactly what is left', async () => {
            mockLoad([paid]);
            paymentsAPI.refund.mockResolvedValue({});
            window.prompt.mockReturnValue('60');
            renderPage();
            await clickRefund();
            await waitFor(() => expect(paymentsAPI.refund).toHaveBeenCalledWith(1, 6000, expect.any(String)));
        });

        it('does nothing when the prompt is cancelled', async () => {
            mockLoad([paid]);
            window.prompt.mockReturnValue(null);
            renderPage();
            await clickRefund();

            expect(paymentsAPI.refund).not.toHaveBeenCalled();
            expect(window.alert).not.toHaveBeenCalled();
        });

        it.each([
            ['more than what is left', '60.01'],
            ['not a number', 'abc'],
            ['zero', '0'],
            ['empty', ''],
        ])('rejects an amount that is %s', async (_name, input) => {
            mockLoad([paid]);
            window.prompt.mockReturnValue(input);
            renderPage();
            await clickRefund();

            expect(window.alert).toHaveBeenCalledWith('Enter a valid amount');
            expect(paymentsAPI.refund).not.toHaveBeenCalled();
        });

        it('alerts when the refund API fails', async () => {
            mockLoad([paid]);
            paymentsAPI.refund.mockRejectedValue({ response: { data: { error: 'Invalid amount' } } });
            window.prompt.mockReturnValue('10');
            renderPage();
            await clickRefund();

            await waitFor(() => expect(window.alert).toHaveBeenCalledWith('Enter a valid amount'));
            expect(paymentsAPI.getAll).toHaveBeenCalledTimes(1);
        });

        it('sends a fresh idempotency key with each refund', async () => {
            mockLoad([paid]);
            paymentsAPI.refund.mockResolvedValue({});
            window.prompt.mockReturnValue('10');
            renderPage();

            await clickRefund();
            await waitFor(() => expect(paymentsAPI.refund).toHaveBeenCalledTimes(1));
            await waitFor(() => expect(paymentsAPI.getAll).toHaveBeenCalledTimes(2));
            await clickRefund();
            await waitFor(() => expect(paymentsAPI.refund).toHaveBeenCalledTimes(2));

            const [first, second] = paymentsAPI.refund.mock.calls.map((c) => c[2]);
            expect(first).toEqual(expect.any(String));
            expect(first.length).toBeGreaterThan(0);
            expect(first.length).toBeLessThanOrEqual(100);
            expect(second).not.toBe(first);
        });

        it('resends the same key when the same refund is retried after a failure', async () => {
            mockLoad([paid]);
            paymentsAPI.refund
                .mockRejectedValueOnce(new Error('timeout'))
                .mockResolvedValueOnce({});
            window.prompt.mockReturnValue('10');
            renderPage();

            await clickRefund();
            await waitFor(() => expect(window.alert).toHaveBeenCalled());
            await clickRefund();
            await waitFor(() => expect(paymentsAPI.refund).toHaveBeenCalledTimes(2));

            const [first, retry] = paymentsAPI.refund.mock.calls.map((c) => c[2]);
            expect(retry).toBe(first);
        });

        it.each([
            ['en', 'This refund was already sent with a different amount'],
            ['he', 'ההחזר הזה כבר נשלח עם סכום אחר'],
        ])('explains a reused idempotency key (%s)', async (language, message) => {
            localStorage.setItem('language', language);
            mockLoad([paid]);
            paymentsAPI.refund.mockRejectedValue({
                response: { status: 409, data: { error: 'Idempotency key already used for a different refund' } },
            });
            window.prompt.mockReturnValue('10');
            renderPage();
            const row = await screen.findByTestId('payment-row-1');
            userEvent.click(within(row).getByRole('button', { name: language === 'en' ? 'Refund' : 'החזר' }));

            await waitFor(() => expect(window.alert).toHaveBeenCalledWith(message));
        });
    });
});

describe('Payments page — Hebrew', () => {
    it('renders headings, summary and actions in Hebrew', async () => {
        localStorage.setItem('language', 'he');
        mockLoad();
        renderPage();

        expect(await screen.findByRole('heading', { name: 'תשלומים' })).toBeInTheDocument();
        const row = await screen.findByTestId('payment-row-1');
        expect(within(row).getByRole('button', { name: 'סימון כשולם' })).toBeInTheDocument();
        expect(within(row).getByRole('button', { name: 'ביטול הבקשה' })).toBeInTheDocument();
        expect(screen.getByTestId('summary-collected')).toHaveTextContent(/נגבה/);
        expect(screen.getByTestId('summary-fee')).toHaveTextContent(/לחיוב/);
        expect(screen.getByText('עמלת RouteWise', { selector: 'th' })).toBeInTheDocument();
        expect(screen.queryByText('Payments')).not.toBeInTheDocument();
        expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    });

    it('shows the Hebrew empty state', async () => {
        localStorage.setItem('language', 'he');
        mockLoad([]);
        renderPage();
        expect(await screen.findByText('אין תשלומים בתקופה הזו')).toBeInTheDocument();
    });
});
