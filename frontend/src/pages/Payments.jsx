import { useCallback, useEffect, useRef, useState } from 'react';
import Layout from '../components/Layout';
import { paymentsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { PaymentStatusBadge, MarkPaidControl, paymentErrorMessage } from '../components/PaymentControls';
import { formatAgorot, shekelsToAgorot, newIdempotencyKey } from '../utils/money';
import FeeStatementsPanel from '../components/FeeStatementsPanel';
import UnpaidJobsPanel from '../components/UnpaidJobsPanel';
import { Button, useFeedback } from '../components/ui';
import { format } from 'date-fns';

const BRAND = '#1e3a5f';

// YYYY-MM-DD for the first day of this month and today (local time).
const isoDate = (d) => format(d, 'yyyy-MM-dd');
const monthStart = () => {
    const d = new Date();
    return isoDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

const SummaryCard = ({ label, value, hint, testId }) => (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5" data-testid={testId}>
        <p className="text-xs font-semibold text-gray-600 ">{label}</p>
        <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums" style={{ color: BRAND }}>{value}</p>
        {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </div>
);

const Payments = () => {
    const { t, language } = useLanguage();
    const { notify, confirm, prompt } = useFeedback();
    const [from, setFrom] = useState(monthStart);
    const [to, setTo] = useState(() => isoDate(new Date()));
    const [status, setStatus] = useState('');
    const [payments, setPayments] = useState([]);
    const [summary, setSummary] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [refunding, setRefunding] = useState(null); // payment id with a refund in flight
    // One key per intended refund (payment + amount), kept until it succeeds: retrying after a
    // failure or timeout resends the same key, so the server applies it at most once.
    const refundKeys = useRef({});

    const money = (agorot) => formatAgorot(agorot, language);

    const load = useCallback(async () => {
        setError('');
        try {
            const range = { from: from || undefined, to: to || undefined };
            const [listRes, sumRes] = await Promise.all([
                paymentsAPI.getAll({ ...range, status: status || undefined }),
                paymentsAPI.getSummary(range),
            ]);
            setPayments(listRes.data || []);
            setSummary(sumRes.data);
        } catch (err) {
            console.error('Failed to load payments:', err);
            setError(t('payments.errors.load'));
        } finally {
            setLoading(false);
        }
    }, [from, to, status, t]);

    useEffect(() => { load(); }, [load]);

    const cancel = async (p) => {
        if (!(await confirm(t('payments.confirmCancel'), { danger: true, confirmLabel: t('payments.cancel'), cancelLabel: t('common.close') }))) return;
        try {
            await paymentsAPI.cancel(p.id);
            await load();
        } catch (err) {
            notify.error(paymentErrorMessage(err, t));
        }
    };

    const refund = async (p) => {
        if (refunding) return;
        const left = p.amount_agorot - p.refunded_agorot;
        const input = await prompt(t('payments.refundPrompt', { max: money(left) }), (left / 100).toString(),
            { inputMode: 'decimal', confirmLabel: t('payments.refund') });
        if (input === null) return;
        const amount = shekelsToAgorot(input);
        if (!amount || amount > left) {
            notify.error(t('payments.errors.invalidAmount'));
            return;
        }
        const intent = `${p.id}:${amount}`;
        if (!refundKeys.current[intent]) refundKeys.current[intent] = newIdempotencyKey();
        setRefunding(p.id);
        try {
            await paymentsAPI.refund(p.id, amount, refundKeys.current[intent]);
            delete refundKeys.current[intent];
            await load();
        } catch (err) {
            notify.error(paymentErrorMessage(err, t));
        } finally {
            setRefunding(null);
        }
    };

    const feePercent = (bps) => `${(bps / 100).toLocaleString(language === 'he' ? 'he-IL' : 'en-US')}%`;

    return (
        <Layout>
            <div>
                <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
                    <div>
                        <h1 className="text-2xl font-bold text-gray-900">{t('payments.title')}</h1>
                        <p className="text-sm text-gray-600 mt-1">{t('payments.subtitle')}</p>
                    </div>
                    <div className="flex flex-wrap items-end gap-2 text-sm">
                        <label className="flex flex-col text-xs text-gray-600">
                            {t('payments.from')}
                            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
                                className="h-11 sm:h-10 rounded-xl border border-gray-300 bg-white px-2 text-base sm:text-sm" />
                        </label>
                        <label className="flex flex-col text-xs text-gray-600">
                            {t('payments.to')}
                            <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
                                className="h-11 sm:h-10 rounded-xl border border-gray-300 bg-white px-2 text-base sm:text-sm" />
                        </label>
                        <label className="flex flex-col text-xs text-gray-600">
                            {t('payments.statusFilter')}
                            <select value={status} onChange={(e) => setStatus(e.target.value)}
                                className="h-11 sm:h-10 rounded-xl border border-gray-300 bg-white px-2 text-base sm:text-sm">
                                <option value="">{t('payments.allStatuses')}</option>
                                {['pending', 'paid', 'refunded', 'cancelled', 'failed'].map((s) => (
                                    <option key={s} value={s}>{t(`payments.statusNames.${s}`)}</option>
                                ))}
                            </select>
                        </label>
                    </div>
                </div>

                {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

                {summary && (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
                        <SummaryCard testId="summary-collected" label={t('payments.summary.collected')}
                            value={money(summary.collected_agorot)}
                            hint={t(summary.paid_count === 1 ? 'payments.summary.paidCountOne' : 'payments.summary.paidCount', { count: summary.paid_count })} />
                        <SummaryCard testId="summary-net" label={t('payments.summary.net')}
                            value={money(summary.provider_net_agorot)} />
                        <SummaryCard testId="summary-fee" label={t('payments.summary.fee')}
                            value={money(summary.platform_fee_agorot)}
                            hint={summary.fee_owed_agorot > 0
                                ? t('payments.summary.feeOwed', { amount: money(summary.fee_owed_agorot) })
                                : undefined} />
                        <SummaryCard testId="summary-pending" label={t('payments.summary.pending')}
                            value={money(summary.pending_agorot)}
                            hint={t(summary.pending_count === 1 ? 'payments.summary.pendingCountOne' : 'payments.summary.pendingCount', { count: summary.pending_count })} />
                    </div>
                )}

                <UnpaidJobsPanel fetchJobs={paymentsAPI.getUnpaidJobs} hideWhenEmpty />

                {loading ? (
                    <p className="text-sm text-gray-600">{t('payments.loading')}</p>
                ) : payments.length === 0 ? (
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-10 text-center">
                        <p className="text-gray-600 font-medium">{t('payments.empty')}</p>
                        <p className="text-sm text-gray-600 mt-1">{t('payments.emptyHint')}</p>
                    </div>
                ) : (
                    <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-x-auto">
                        {/* On phones each row stacks like a card, so its actions stay on screen. */}
                        <table className="block md:table w-full text-sm">
                            <thead className="hidden md:table-header-group bg-gray-50 text-xs text-gray-600">
                                <tr>
                                    <th className="px-4 py-3 text-start">{t('payments.columns.job')}</th>
                                    <th className="px-4 py-3 text-start">{t('payments.columns.date')}</th>
                                    <th className="px-4 py-3 text-start">{t('payments.columns.status')}</th>
                                    <th className="px-4 py-3 text-end">{t('payments.columns.amount')}</th>
                                    <th className="px-4 py-3 text-end hidden md:table-cell">{t('payments.columns.fee')}</th>
                                    <th className="px-4 py-3 text-end hidden md:table-cell">{t('payments.columns.net')}</th>
                                    <th className="px-4 py-3" />
                                </tr>
                            </thead>
                            <tbody className="block md:table-row-group divide-y divide-gray-100">
                                {payments.map((p) => (
                                    <tr key={p.id} data-testid={`payment-row-${p.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 md:table-row">
                                        <td className="order-1 flex-1 basis-2/3 md:px-4 md:py-3">
                                            <p className="font-medium text-gray-900">{p.job_title || `#${p.job_id}`}</p>
                                            <p className="text-xs text-gray-600">{p.customer_name}</p>
                                        </td>
                                        <td className="order-4 text-gray-600 md:px-4 md:py-3">
                                            {/* Requested date: the same date the period filter and totals use. */}
                                            {format(new Date(p.created_at), 'dd/MM/yyyy')}
                                        </td>
                                        <td className="order-3 md:px-4 md:py-3">
                                            <PaymentStatusBadge payment={p} />
                                            {p.status === 'paid' && p.collected_via === 'direct' && (
                                                <p className="text-xs text-gray-600 mt-1">{t('payments.collectedDirect')}</p>
                                            )}
                                        </td>
                                        <td className="order-2 text-end font-semibold tabular-nums md:px-4 md:py-3">{money(p.amount_agorot)}</td>
                                        <td className="px-4 py-3 text-end text-gray-600 hidden md:table-cell">
                                            {money(p.platform_fee_agorot)}
                                            <span className="text-xs text-gray-600"> ({feePercent(p.platform_fee_bps)})</span>
                                        </td>
                                        <td className="px-4 py-3 text-end hidden md:table-cell">{money(p.provider_net_agorot)}</td>
                                        <td className="order-5 w-full md:w-auto text-end whitespace-nowrap md:px-4 md:py-3">
                                            {p.status === 'pending' && (
                                                <span className="inline-flex flex-wrap items-center gap-2">
                                                    {p.payment_url && (
                                                        <a href={p.payment_url} target="_blank" rel="noreferrer"
                                                            className="text-xs font-medium text-[#1e3a5f] hover:opacity-70">
                                                            {t('payments.openLink')}
                                                        </a>
                                                    )}
                                                    <MarkPaidControl payment={p} onChanged={load} />
                                                    <Button size="sm" variant="ghost-danger" onClick={() => cancel(p)}>
                                                        {t('payments.cancel')}
                                                    </Button>
                                                </span>
                                            )}
                                            {p.status === 'paid' && (
                                                <Button size="sm" variant="ghost" onClick={() => refund(p)}
                                                    disabled={refunding !== null} loading={refunding === p.id}>
                                                    {t('payments.refund')}
                                                </Button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                <div className="mt-8">
                    <FeeStatementsPanel />
                </div>
            </div>
        </Layout>
    );
};

export default Payments;
