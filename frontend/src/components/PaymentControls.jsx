import { useState } from 'react';
import { paymentsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot, shekelsToAgorot, PAYMENT_METHODS } from '../utils/money';

const STATUS_STYLES = {
    pending: 'bg-amber-50 text-amber-700',
    paid: 'bg-emerald-50 text-emerald-700',
    refunded: 'bg-gray-100 text-gray-600',
    cancelled: 'bg-gray-100 text-gray-500',
    failed: 'bg-red-50 text-red-700',
};

// Error messages the API sends that deserve their own translation.
const API_ERRORS = {
    'Job already has an open payment': 'payments.errors.alreadyOpen',
    'Invalid amount': 'payments.errors.invalidAmount',
    'Payment status does not allow this': 'payments.errors.badState',
    'A cancelled job cannot be charged': 'payments.errors.jobCancelled',
    'Idempotency key already used for a different refund': 'payments.errors.keyReused',
};

export const paymentErrorMessage = (error, t) =>
    t(API_ERRORS[error?.response?.data?.error] || 'payments.errors.generic');

export const PaymentStatusBadge = ({ payment }) => {
    const { t, language } = useLanguage();
    const amount = formatAgorot(payment.amount_agorot, language);
    const label = payment.status === 'paid' && payment.refunded_agorot > 0
        ? t('payments.status.partiallyRefunded', { amount })
        : t(`payments.status.${payment.status}`, { amount });
    return (
        <span
            data-testid={`payment-status-${payment.id}`}
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[payment.status] || ''}`}
        >
            {label}
            {payment.method && payment.status !== 'pending' ? ` · ${t(`payments.methods.${payment.method}`)}` : ''}
        </span>
    );
};

// "Mark paid": pick how the customer paid, then confirm. The organization collected this
// money itself, so RouteWise's fee on it is billed later (shown as "fee owed").
export const MarkPaidControl = ({ payment, onChanged }) => {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [method, setMethod] = useState('bit');
    const [busy, setBusy] = useState(false);

    const submit = async () => {
        setBusy(true);
        try {
            await paymentsAPI.markPaid(payment.id, method);
            setOpen(false);
            await onChanged?.();
        } catch (error) {
            alert(paymentErrorMessage(error, t));
        } finally {
            setBusy(false);
        }
    };

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                className="text-xs bg-emerald-500 hover:bg-emerald-600 text-white px-3 py-1 rounded-lg font-semibold transition-colors"
            >
                {t('payments.markPaid')}
            </button>
        );
    }
    return (
        <span className="inline-flex items-center gap-1">
            <select
                aria-label={t('payments.method')}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="text-xs border border-gray-200 rounded-lg px-2 py-1 bg-white"
            >
                {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{t(`payments.methods.${m}`)}</option>
                ))}
            </select>
            <button
                onClick={submit}
                disabled={busy}
                className="text-xs bg-emerald-500 hover:bg-emerald-600 text-white px-3 py-1 rounded-lg font-semibold disabled:opacity-50"
            >
                {t('payments.confirmPaid')}
            </button>
            <button onClick={() => setOpen(false)} className="text-xs text-gray-500 hover:text-gray-700">
                {t('payments.cancelAction')}
            </button>
        </span>
    );
};

// What a job row shows about getting paid: a "Request payment" button once the job is done,
// then the payment's status and the next action.
export const JobPaymentControl = ({ job, payment, onChanged }) => {
    const { t } = useLanguage();
    const [busy, setBusy] = useState(false);

    const live = payment && (payment.status === 'pending' || payment.status === 'paid');
    if (live) {
        return (
            <>
                <PaymentStatusBadge payment={payment} />
                {payment.status === 'pending' && <MarkPaidControl payment={payment} onChanged={onChanged} />}
            </>
        );
    }
    if (job.status !== 'completed') return null;

    const request = async () => {
        let amount;
        if (!job.price) {
            amount = shekelsToAgorot(window.prompt(t('payments.amountPrompt')));
            if (!amount) return;
        }
        setBusy(true);
        try {
            await paymentsAPI.requestForJob(job.id, amount);
            await onChanged?.();
        } catch (error) {
            alert(paymentErrorMessage(error, t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <button
            onClick={request}
            disabled={busy}
            className="text-xs bg-[#1e3a5f] hover:opacity-90 text-white px-3 py-1 rounded-lg font-semibold transition-opacity disabled:opacity-50"
        >
            {t('payments.request')}
        </button>
    );
};
