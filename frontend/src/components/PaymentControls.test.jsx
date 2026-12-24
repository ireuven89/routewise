import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

import {
    PaymentStatusBadge,
    MarkPaidControl,
    JobPaymentControl,
    paymentErrorMessage,
} from './PaymentControls';
import { LanguageProvider } from '../context/LanguageContext';
import { paymentsAPI } from '../api/client';

jest.mock('../api/client', () => ({
    paymentsAPI: {
        requestForJob: jest.fn(),
        markPaid: jest.fn(),
    },
}));

const renderWithLanguage = (ui) => render(<LanguageProvider>{ui}</LanguageProvider>);

const makePayment = (overrides = {}) => ({
    id: 9,
    job_id: 1,
    amount_agorot: 45050,
    refunded_agorot: 0,
    status: 'pending',
    method: null,
    ...overrides,
});

const makeJob = (overrides = {}) => ({ id: 1, status: 'completed', price: 450.5, ...overrides });

const apiError = (message) => ({ response: { data: { error: message } } });

beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('language', 'en');
    jest.clearAllMocks();
    window.alert = jest.fn();
    window.prompt = jest.fn();
});

// ─── paymentErrorMessage ────────────────────────────────────────────────────

describe('paymentErrorMessage', () => {
    const t = (key) => key;
    it.each([
        ['Job already has an open payment', 'payments.errors.alreadyOpen'],
        ['Invalid amount', 'payments.errors.invalidAmount'],
        ['Payment status does not allow this', 'payments.errors.badState'],
        ['A cancelled job cannot be charged', 'payments.errors.jobCancelled'],
        ['Idempotency key already used for a different refund', 'payments.errors.keyReused'],
        ['Something else', 'payments.errors.generic'],
    ])('maps %p to %p', (message, key) => {
        expect(paymentErrorMessage(apiError(message), t)).toBe(key);
    });

    it.each([[undefined], [new Error('network')], [{ response: {} }]])('falls back to generic for %p', (err) => {
        expect(paymentErrorMessage(err, t)).toBe('payments.errors.generic');
    });
});

// ─── PaymentStatusBadge ─────────────────────────────────────────────────────

describe('PaymentStatusBadge', () => {
    it.each([
        ['pending', {}, 'Awaiting payment ₪450.50'],
        ['paid', { method: 'cash' }, 'Paid ₪450.50 · Cash'],
        ['paid', { method: 'bank_transfer' }, 'Paid ₪450.50 · Bank transfer'],
        ['paid', { method: null }, 'Paid ₪450.50'],
        ['paid', { method: 'bit', refunded_agorot: 1000 }, 'Paid ₪450.50 · partly refunded · Bit'],
        ['refunded', { method: 'card', refunded_agorot: 45050 }, 'Refunded · Card'],
        ['cancelled', {}, 'Cancelled'],
        ['failed', {}, 'Payment failed'],
    ])('%s %p -> %p', (status, extra, label) => {
        renderWithLanguage(<PaymentStatusBadge payment={makePayment({ status, ...extra })} />);
        expect(screen.getByTestId('payment-status-9')).toHaveTextContent(label);
    });

    it('hides the method on a pending payment', () => {
        renderWithLanguage(<PaymentStatusBadge payment={makePayment({ method: 'bit' })} />);
        expect(screen.getByTestId('payment-status-9')).toHaveTextContent('Awaiting payment ₪450.50');
        expect(screen.getByTestId('payment-status-9')).not.toHaveTextContent('Bit');
    });

    it('renders in Hebrew', () => {
        localStorage.setItem('language', 'he');
        renderWithLanguage(<PaymentStatusBadge payment={makePayment({ status: 'paid', method: 'bit' })} />);
        const badge = screen.getByTestId('payment-status-9');
        expect(badge).toHaveTextContent(/שולם/);
        expect(badge).toHaveTextContent(/ביט/);
    });
});

// ─── MarkPaidControl ────────────────────────────────────────────────────────

describe('MarkPaidControl', () => {
    it('opens the method picker, defaults to Bit and submits', async () => {
        paymentsAPI.markPaid.mockResolvedValue({});
        const onChanged = jest.fn();
        renderWithLanguage(<MarkPaidControl payment={makePayment()} onChanged={onChanged} />);

        userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
        const select = screen.getByRole('combobox', { name: 'Payment method' });
        expect(select).toHaveValue('bit');
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
            'Bit', 'Card', 'Cash', 'Bank transfer', 'Other',
        ]);

        userEvent.selectOptions(select, 'cash');
        userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

        await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
        expect(paymentsAPI.markPaid).toHaveBeenCalledWith(9, 'cash');
        expect(screen.getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
        expect(window.alert).not.toHaveBeenCalled();
    });

    it('closes the picker on cancel without calling the API', () => {
        renderWithLanguage(<MarkPaidControl payment={makePayment()} />);
        userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
        userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        expect(paymentsAPI.markPaid).not.toHaveBeenCalled();
    });

    it('alerts the mapped error and stays open on failure', async () => {
        paymentsAPI.markPaid.mockRejectedValue(apiError('Payment status does not allow this'));
        const onChanged = jest.fn();
        renderWithLanguage(<MarkPaidControl payment={makePayment()} onChanged={onChanged} />);

        userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
        userEvent.click(screen.getByRole('button', { name: 'Confirm' }));

        await waitFor(() =>
            expect(window.alert).toHaveBeenCalledWith('This payment can no longer be changed that way')
        );
        expect(onChanged).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Confirm' })).toBeEnabled();
    });

    it('works without an onChanged callback', async () => {
        paymentsAPI.markPaid.mockResolvedValue({});
        renderWithLanguage(<MarkPaidControl payment={makePayment()} />);
        userEvent.click(screen.getByRole('button', { name: 'Mark paid' }));
        userEvent.click(screen.getByRole('button', { name: 'Confirm' }));
        expect(await screen.findByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
        expect(window.alert).not.toHaveBeenCalled();
    });
});

// ─── JobPaymentControl ──────────────────────────────────────────────────────

describe('JobPaymentControl', () => {
    it.each(['scheduled', 'in_progress', 'cancelled'])('renders nothing for a %s job without a payment', (status) => {
        const { container } = renderWithLanguage(<JobPaymentControl job={makeJob({ status })} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('requests payment at the job price (no amount sent)', async () => {
        paymentsAPI.requestForJob.mockResolvedValue({});
        const onChanged = jest.fn();
        renderWithLanguage(<JobPaymentControl job={makeJob()} onChanged={onChanged} />);

        userEvent.click(screen.getByRole('button', { name: 'Request payment' }));

        await waitFor(() => expect(onChanged).toHaveBeenCalled());
        expect(paymentsAPI.requestForJob).toHaveBeenCalledWith(1, undefined);
        expect(window.prompt).not.toHaveBeenCalled();
    });

    it('asks for an amount when the job has no price', async () => {
        paymentsAPI.requestForJob.mockResolvedValue({});
        window.prompt.mockReturnValue('250.5');
        renderWithLanguage(<JobPaymentControl job={makeJob({ price: null })} onChanged={jest.fn()} />);

        userEvent.click(screen.getByRole('button', { name: 'Request payment' }));

        expect(window.prompt).toHaveBeenCalledWith('This job has no price. How much should the customer pay (₪)?');
        await waitFor(() => expect(paymentsAPI.requestForJob).toHaveBeenCalledWith(1, 25050));
    });

    it.each([
        ['cancelled', null],
        ['empty', ''],
        ['invalid', 'abc'],
        ['zero', '0'],
        ['negative', '-10'],
    ])('does not call the API when the prompt is %s', (_name, answer) => {
        window.prompt.mockReturnValue(answer);
        renderWithLanguage(<JobPaymentControl job={makeJob({ price: 0 })} />);

        userEvent.click(screen.getByRole('button', { name: 'Request payment' }));

        expect(window.prompt).toHaveBeenCalled();
        expect(paymentsAPI.requestForJob).not.toHaveBeenCalled();
    });

    it.each([
        ['Job already has an open payment', 'This job already has an open payment request'],
        ['A cancelled job cannot be charged', 'A cancelled job cannot be charged'],
        ['Invalid amount', 'Enter a valid amount'],
        ['boom', 'Payment action failed'],
    ])('alerts the mapped API error %p', async (apiMsg, shown) => {
        paymentsAPI.requestForJob.mockRejectedValue(apiError(apiMsg));
        const onChanged = jest.fn();
        renderWithLanguage(<JobPaymentControl job={makeJob()} onChanged={onChanged} />);

        userEvent.click(screen.getByRole('button', { name: 'Request payment' }));

        await waitFor(() => expect(window.alert).toHaveBeenCalledWith(shown));
        expect(onChanged).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Request payment' })).toBeEnabled();
    });

    it('shows the badge and "Mark paid" for a pending payment', () => {
        renderWithLanguage(<JobPaymentControl job={makeJob()} payment={makePayment()} />);
        expect(screen.getByTestId('payment-status-9')).toHaveTextContent('Awaiting payment ₪450.50');
        expect(screen.getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Request payment' })).not.toBeInTheDocument();
    });

    it('shows only the badge for a paid payment', () => {
        renderWithLanguage(<JobPaymentControl job={makeJob()} payment={makePayment({ status: 'paid', method: 'cash' })} />);
        expect(screen.getByTestId('payment-status-9')).toHaveTextContent('Paid ₪450.50 · Cash');
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('shows a pending payment even if the job is no longer completed', () => {
        renderWithLanguage(<JobPaymentControl job={makeJob({ status: 'in_progress' })} payment={makePayment()} />);
        expect(screen.getByTestId('payment-status-9')).toBeInTheDocument();
    });

    it.each(['cancelled', 'failed', 'refunded'])('offers a new request after a %s payment', (status) => {
        renderWithLanguage(<JobPaymentControl job={makeJob()} payment={makePayment({ status })} />);
        expect(screen.getByRole('button', { name: 'Request payment' })).toBeInTheDocument();
        expect(screen.queryByTestId('payment-status-9')).not.toBeInTheDocument();
    });

    it('renders the request button in Hebrew', () => {
        localStorage.setItem('language', 'he');
        renderWithLanguage(<JobPaymentControl job={makeJob()} />);
        expect(screen.getByRole('button', { name: 'בקשת תשלום' })).toBeInTheDocument();
    });
});
