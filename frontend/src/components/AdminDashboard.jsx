import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { FiDownload } from 'react-icons/fi';
import { adminAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';
import { formatDate, jobTitle, serviceTypeLabel } from '../utils/format';
import { downloadCsv } from '../utils/csv';
import { Badge, Button, Card, ErrorState, Field, Input, Select } from './ui';

const STATUSES = ['paid', 'pending', 'refunded', 'cancelled', 'failed'];
const STATUS_TONES = { paid: 'success', pending: 'warning', failed: 'danger' };

const Stat = ({ label, value, hint, testId }) => (
    <Card data-testid={testId}>
        <p className="text-xs font-semibold text-gray-600">{label}</p>
        <p className="mt-2 text-xl sm:text-2xl font-bold tabular-nums text-brand-700">{value}</p>
        {hint && <p className="mt-1 text-xs text-gray-600">{hint}</p>}
    </Card>
);

// One color: the bars show amounts of the same thing, and every bar carries its own number.
const JobsByService = ({ jobs, total }) => {
    const { t } = useLanguage();
    const max = Math.max(1, ...jobs.map((j) => j.count));
    return (
        <Card className="mb-6" data-testid="jobs-by-service">
            <h2 className="text-lg font-semibold text-gray-900">{t('admin.dashboard.jobsTitle')}</h2>
            <p className="mt-1 text-2xl font-bold tabular-nums text-brand-700" data-testid="jobs-total">{total}</p>
            {jobs.length === 0 ? (
                <p className="mt-2 text-sm text-gray-600">{t('admin.dashboard.noJobs')}</p>
            ) : (
                <ul className="mt-4 space-y-3">
                    {jobs.map((j) => (
                        <li key={j.service_type} data-testid={`jobs-${j.service_type}`}
                            className="grid grid-cols-[7rem_1fr_5rem] sm:grid-cols-[10rem_1fr_6rem] items-center gap-3 text-sm">
                            <span className="text-gray-900">
                                {j.service_type === 'other' ? t('admin.dashboard.otherService') : serviceTypeLabel(t, j.service_type)}
                            </span>
                            <span aria-hidden="true" className="h-4">
                                <span className="block h-full min-w-1 rounded-e bg-brand-500" style={{ width: `${(j.count / max) * 100}%` }} />
                            </span>
                            <span className="text-end tabular-nums text-gray-600">
                                <span className="font-semibold text-gray-900">{j.count}</span>
                                {' · '}{Math.round((j.count / total) * 100)}%
                            </span>
                        </li>
                    ))}
                </ul>
            )}
        </Card>
    );
};

// RouteWise staff: every provider's payments, fees and completed jobs in one month. View only:
// customers pay providers directly, so only the provider can change a payment.
const AdminDashboard = () => {
    const { t, language } = useLanguage();
    const [month, setMonth] = useState(() => format(new Date(), 'yyyy-MM'));
    const [attempt, setAttempt] = useState(0);
    const [data, setData] = useState(null);
    const [failed, setFailed] = useState(false);
    const [providerId, setProviderId] = useState('');
    const [status, setStatus] = useState('');

    useEffect(() => {
        if (!month) return undefined;
        let live = true;
        setData(null);
        setFailed(false);
        adminAPI.getDashboard(month)
            .then((res) => live && setData(res.data))
            .catch((err) => {
                console.error('Failed to load the admin dashboard:', err);
                if (live) setFailed(true);
            });
        return () => { live = false; };
    }, [month, attempt]);

    const money = (agorot) => formatAgorot(agorot, language);
    const methodName = (p) => (p.method ? t(`payments.methods.${p.method}`) : '');
    const title = (p) => jobTitle({ title: p.job_title, metadata: p.from_request ? { source: 'service_request' } : undefined }, t);
    const providers = data?.providers || [];
    const payments = (data?.payments || []).filter((p) =>
        (!providerId || String(p.organization_id) === providerId) && (!status || p.status === status));

    const changeMonth = (value) => {
        setMonth(value);
        setProviderId(''); // the provider may have nothing in the new month
    };

    const download = () => {
        const c = 'admin.dashboard.csv';
        downloadCsv(`routewise-payments-${month}.csv`, [
            [t(`${c}.date`), t('admin.provider'), t(`${c}.customer`), t(`${c}.job`), t(`${c}.amount`),
                t(`${c}.refunded`), t(`${c}.fee`), t(`${c}.feeState`), t('payments.method'), t('payments.columns.status')],
            ...payments.map((p) => [
                formatDate(p.date), p.organization_name, p.customer_name, title(p), p.amount_agorot / 100,
                p.refunded_agorot / 100, p.fee_agorot / 100,
                p.fee_state ? t(`admin.dashboard.feeStates.${p.fee_state}`) : '',
                methodName(p), t(`payments.statusNames.${p.status}`),
            ]),
        ]);
    };

    const totals = data?.totals;
    const th = 'py-2 px-2 font-semibold';
    return (
        <div>
            <Field label={t('admin.month')} className="mb-6 w-48">
                <Input type="month" value={month} onChange={(e) => changeMonth(e.target.value)} />
            </Field>

            {failed && <Card><ErrorState onRetry={() => setAttempt((n) => n + 1)} /></Card>}
            {!failed && !data && month && <p role="status" className="text-sm text-gray-600">{t('payments.loading')}</p>}

            {data && (
                <>
                    <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 mb-6">
                        <Stat testId="total-collected" label={t('admin.dashboard.collected')} value={money(totals.collected_agorot)}
                            hint={t(totals.payment_count === 1 ? 'payments.summary.paidCountOne' : 'admin.dashboard.paymentCount', { count: totals.payment_count })} />
                        <Stat testId="total-refunded" label={t('admin.dashboard.refunded')} value={money(totals.refunded_agorot)} />
                        <Stat testId="total-fee" label={t('admin.dashboard.fee')} value={money(totals.fee_agorot)} />
                        <Stat testId="total-received" label={t('admin.dashboard.feeReceived')} value={money(totals.fee_received_agorot)} />
                        <Stat testId="total-owed" label={t('admin.dashboard.feeOwed')} value={money(totals.fee_owed_agorot)} />
                        <Stat testId="total-balance" label={t('admin.dashboard.balance')} value={money(totals.balance_agorot)}
                            hint={t('admin.dashboard.balanceHint')} />
                    </div>

                    <JobsByService jobs={data.jobs_by_service || []} total={totals.jobs_completed} />

                    <Card className="mb-6">
                        <h2 className="text-lg font-semibold text-gray-900">{t('admin.dashboard.providers')}</h2>
                        <p className="mt-1 text-sm text-gray-600">{t('admin.dashboard.providersHint')}</p>
                        {providers.length === 0 ? (
                            <p className="mt-4 text-sm text-gray-600">{t('admin.dashboard.noProviders')}</p>
                        ) : (
                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full min-w-[46rem] text-sm">
                                    <thead className="text-xs text-gray-600">
                                        <tr>
                                            <th className={`${th} text-start`}>{t('admin.provider')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.balanceShort')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.jobs')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.payments')}</th>
                                            <th className={`${th} text-end`}>{t('admin.collected')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.fee')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.received')}</th>
                                            <th className={`${th} text-end`}>{t('admin.dashboard.owed')}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-100 tabular-nums">
                                        {providers.map((p) => {
                                            const id = String(p.organization_id);
                                            const selected = id === providerId;
                                            return (
                                                <tr key={id} data-testid={`provider-${id}`} className={selected ? 'bg-brand-50' : undefined}>
                                                    <td className="px-2 text-start">
                                                        <button type="button" aria-pressed={selected}
                                                            onClick={() => setProviderId(selected ? '' : id)}
                                                            className="py-3 text-start font-medium text-brand-700 underline underline-offset-2 hover:text-brand-500">
                                                            {p.organization_name}
                                                        </button>
                                                    </td>
                                                    <td className="px-2 text-end font-semibold text-gray-900">
                                                        {p.balance_agorot < 0
                                                            ? t('admin.dashboard.credit', { amount: money(-p.balance_agorot) })
                                                            : money(p.balance_agorot)}
                                                    </td>
                                                    <td className="px-2 text-end">{p.jobs_completed}</td>
                                                    <td className="px-2 text-end">{p.payment_count}</td>
                                                    <td className="px-2 text-end">{money(p.collected_agorot)}</td>
                                                    <td className="px-2 text-end">{money(p.fee_agorot)}</td>
                                                    <td className="px-2 text-end">{money(p.fee_received_agorot)}</td>
                                                    <td className="px-2 text-end">{money(p.fee_owed_agorot)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </Card>

                    <Card data-testid="admin-payments">
                        <div className="flex flex-wrap items-end justify-between gap-3">
                            <h2 className="text-lg font-semibold text-gray-900">{t('admin.dashboard.paymentsTitle')}</h2>
                            <div className="flex flex-wrap items-end gap-3 w-full sm:w-auto">
                                <Field label={t('admin.provider')} className="w-full sm:w-48">
                                    <Select value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                                        <option value="">{t('admin.allStatuses')}</option>
                                        {providers.map((p) => (
                                            <option key={p.organization_id} value={p.organization_id}>{p.organization_name}</option>
                                        ))}
                                    </Select>
                                </Field>
                                <Field label={t('payments.columns.status')} className="flex-1 sm:flex-none sm:w-40">
                                    <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                                        <option value="">{t('admin.allStatuses')}</option>
                                        {STATUSES.map((s) => <option key={s} value={s}>{t(`payments.statusNames.${s}`)}</option>)}
                                    </Select>
                                </Field>
                                <Button variant="secondary" onClick={download} disabled={payments.length === 0}>
                                    <FiDownload aria-hidden="true" /> {t('admin.dashboard.download')}
                                </Button>
                            </div>
                        </div>
                        {payments.length === 0 ? (
                            <p className="mt-4 text-sm text-gray-600">{t('admin.dashboard.noPayments')}</p>
                        ) : (
                            <table className="mt-4 block md:table w-full text-sm">
                                <thead className="hidden md:table-header-group text-xs text-gray-600">
                                    <tr>
                                        <th className={`${th} text-start`}>{t('payments.columns.date')}</th>
                                        <th className={`${th} text-start`}>{t('admin.provider')}</th>
                                        <th className={`${th} text-start`}>{t('payments.columns.job')}</th>
                                        <th className={`${th} text-end`}>{t('payments.columns.amount')}</th>
                                        <th className={`${th} text-end`}>{t('admin.dashboard.fee')}</th>
                                        <th className={`${th} text-start`}>{t('payments.method')}</th>
                                        <th className={`${th} text-start`}>{t('payments.columns.status')}</th>
                                    </tr>
                                </thead>
                                {/* On phones each payment stacks like a card. */}
                                <tbody className="block md:table-row-group divide-y divide-gray-100">
                                    {payments.map((p) => (
                                        <tr key={p.id} data-testid={`admin-payment-${p.id}`}
                                            className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 py-3 md:table-row">
                                            <td className="order-5 text-gray-600 md:p-2 whitespace-nowrap">{formatDate(p.date)}</td>
                                            <td className="order-1 font-medium text-gray-900 md:p-2">{p.organization_name}</td>
                                            <td className="order-3 md:p-2">
                                                <p className="text-gray-900">{title(p) || `#${p.job_id}`}</p>
                                                <p className="text-xs text-gray-600">{p.customer_name}</p>
                                            </td>
                                            <td className="order-2 text-end tabular-nums md:p-2">
                                                <p className="font-semibold text-gray-900">{money(p.amount_agorot)}</p>
                                                {p.refunded_agorot > 0 && (
                                                    <p className="text-xs text-gray-600">{t('admin.dashboard.refundedAmount', { amount: money(p.refunded_agorot) })}</p>
                                                )}
                                            </td>
                                            <td className="order-4 text-end tabular-nums md:p-2">
                                                {p.fee_state && (
                                                    <>
                                                        <p><span className="md:hidden text-xs text-gray-600">{t('admin.dashboard.fee')} </span>{money(p.fee_agorot)}</p>
                                                        <p className="text-xs text-gray-600">{t(`admin.dashboard.feeStates.${p.fee_state}`)}</p>
                                                    </>
                                                )}
                                            </td>
                                            <td className="order-7 text-gray-600 md:p-2">{methodName(p)}</td>
                                            <td className="order-6 text-end md:text-start md:p-2">
                                                <Badge tone={STATUS_TONES[p.status]}>{t(`payments.statusNames.${p.status}`)}</Badge>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </Card>
                </>
            )}
        </div>
    );
};

export default AdminDashboard;
