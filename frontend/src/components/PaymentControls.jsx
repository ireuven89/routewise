import { useState } from 'react';
import { paymentsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { Badge, Button, useFeedback } from './ui';
import { formatAgorot, shekelsToAgorot, PAYMENT_METHODS } from '../utils/money';

const STATUS_TONES = {
    pending: 'warning',
    paid: 'success',
    refunded: 'gray',
    cancelled: 'gray',
    failed: 'danger',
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
        <Badge data-testid={`payment-status-${payment.id}`} tone={STATUS_TONES[payment.status]}>
            {label}
            {payment.method && payment.status !== 'pending' ? ` · ${t(`payments.methods.${payment.method}`)}` : ''}
        </Badge>
    );
};

// "Mark paid": pick how the customer paid, then confirm. The organization collected this
// money itself, so RouteWise's fee on it is billed later (shown as "fee owed").
export const MarkPaidControl = ({ payment, onChanged }) => {
    const { t } = useLanguage();
    const { notify } = useFeedback();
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
            notify.error(paymentErrorMessage(error, t));
        } finally {
            setBusy(false);
        }
    };

    if (!open) {
        return (
            <Button size="sm" variant="success" onClick={() => setOpen(true)}>
                {t('payments.markPaid')}
            </Button>
        );
    }
    return (
        <span className="inline-flex flex-wrap items-center gap-2">
            <select
                aria-label={t('payments.method')}
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="h-11 sm:h-9 text-base sm:text-sm border border-gray-300 rounded-lg px-2 bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/40"
            >
                {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{t(`payments.methods.${m}`)}</option>
                ))}
            </select>
            <Button size="sm" variant="success" onClick={submit} loading={busy}>
                {t('payments.confirmPaid')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                {t('payments.cancelAction')}
            </Button>
        </span>
    );
};

// What a job row shows about getting paid: a "Request payment" button once the job is done,
// then the payment's status and the next action.
export const JobPaymentControl = ({ job, payment, onChanged }) => {
    const { t } = useLanguage();
    const { notify, prompt } = useFeedback();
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
            amount = shekelsToAgorot(await prompt(t('payments.amountPrompt'), undefined, { inputMode: 'decimal', confirmLabel: t('payments.request') }));
            if (!amount) return;
        }
        setBusy(true);
        try {
            await paymentsAPI.requestForJob(job.id, amount);
            await onChanged?.();
        } catch (error) {
            notify.error(paymentErrorMessage(error, t));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Button size="sm" onClick={request} loading={busy}>
            {t('payments.request')}
        </Button>
    );
};
