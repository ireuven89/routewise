import { useCallback, useEffect, useState } from 'react';
import { format, subMonths } from 'date-fns';
import Layout from '../components/Layout';
import { adminAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';
import { StatementLines, StatementStatus, formatMonth } from '../components/FeeStatementsPanel';
import AdminDashboard from '../components/AdminDashboard';
import CredentialReviewPanel from '../components/CredentialReviewPanel';
import UnpaidJobsPanel from '../components/UnpaidJobsPanel';
import { Button, Card, EmptyState, useFeedback } from '../components/ui';
import { FiLock } from 'react-icons/fi';

const ADMIN_ERRORS = {
    'Statements can only be issued for a month that has ended': 'admin.errors.notOver',
    'Fee statement is already paid': 'admin.errors.alreadyPaid',
};
const adminError = (err, t) => t(ADMIN_ERRORS[err?.response?.data?.error] || 'admin.errors.generic');

// RouteWise staff: issue monthly fee statements, record providers' payments, and review
// completed jobs nobody recorded a payment for.
const PlatformAdmin = () => {
    const { t, language } = useLanguage();
    const { notify, prompt } = useFeedback();
    const [tab, setTab] = useState('dashboard');
    const [month, setMonth] = useState(() => format(subMonths(new Date(), 1), 'yyyy-MM'));
    const [status, setStatus] = useState('open');
    const [statements, setStatements] = useState([]);
    const [forbidden, setForbidden] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const [open, setOpen] = useState({});

    const money = (a) => formatAgorot(a, language);

    const load = useCallback(async () => {
        try {
            const res = await adminAPI.listStatements({ status: status || undefined });
            setStatements(res.data || []);
            setError('');
        } catch (err) {
            if (err.response?.status === 403) {
                setForbidden(true);
                return;
            }
            console.error('Failed to load statements:', err);
            setError(t('admin.errors.load'));
        }
    }, [status, t]);

    useEffect(() => { load(); }, [load]);

    const issue = async () => {
        setBusy(true);
        setNotice('');
        try {
            const res = await adminAPI.issueStatements(month);
            setNotice(t('admin.issued', { count: (res.data.issued || []).length }));
            await load();
        } catch (err) {
            notify.error(adminError(err, t));
        } finally {
            setBusy(false);
        }
    };

    const markReceived = async (s) => {
        const reference = await prompt(t('admin.referencePrompt'), '', { confirmLabel: t('admin.markReceived') });
        if (reference === null) return;
        try {
            await adminAPI.markStatementPaid(s.id, reference.trim());
            await load();
        } catch (err) {
            notify.error(adminError(err, t));
        }
    };

    const toggle = async (id) => {
        if (open[id]) {
            setOpen(({ [id]: _, ...rest }) => rest);
            return;
        }
        try {
            const res = await adminAPI.getStatement(id);
            setOpen((o) => ({ ...o, [id]: res.data }));
        } catch (err) {
            notify.error(adminError(err, t));
        }
    };

    if (forbidden) {
        return (
            <Layout>
                <Card padded={false}><EmptyState icon={FiLock} title={t('admin.forbidden')} /></Card>
            </Layout>
        );
    }

    return (
        <Layout>
            <div>
                <h1 className="text-2xl font-bold text-gray-900">{t('admin.title')}</h1>
                <p className="text-sm text-gray-600 mt-1 mb-6">{t('admin.subtitle')}</p>

                <div role="group" aria-label={t('admin.title')} className="mb-6 flex gap-2 border-b border-gray-200">
                    {['dashboard', 'billing'].map((name) => (
                        <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}
                            className={`-mb-px min-h-11 px-3 border-b-2 text-sm font-semibold ${tab === name
                                ? 'border-brand-700 text-brand-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
                            {t(`admin.tabs.${name}`)}
                        </button>
                    ))}
                </div>

                {tab === 'dashboard' && <AdminDashboard />}
                {tab === 'billing' && (<>
                <CredentialReviewPanel />

                <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <h2 className="text-lg font-semibold text-gray-900">{t('admin.issueTitle')}</h2>
                    <p className="text-sm text-gray-600 mt-1">{t('admin.issueHint')}</p>
                    <div className="mt-4 flex flex-wrap items-end gap-3">
                        <label className="flex flex-col text-xs text-gray-600">
                            {t('admin.month')}
                            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)}
                                aria-label={t('admin.month')}
                                className="h-11 sm:h-10 rounded-xl border border-gray-300 px-2 text-base sm:text-sm" />
                        </label>
                        <Button onClick={issue} disabled={!month} loading={busy}>{t('admin.issue')}</Button>
                        {notice && <span className="text-sm text-green-700" data-testid="issue-notice">{notice}</span>}
                    </div>
                </section>

                <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <h2 className="text-lg font-semibold text-gray-900">{t('admin.statements')}</h2>
                        <select value={status} onChange={(e) => setStatus(e.target.value)}
                            aria-label={t('payments.fees.status')}
                            className="h-11 sm:h-10 rounded-xl border border-gray-300 px-2 text-base sm:text-sm bg-white">
                            <option value="">{t('admin.allStatuses')}</option>
                            <option value="open">{t('payments.fees.statusNames.open')}</option>
                            <option value="paid">{t('payments.fees.statusNames.paid')}</option>
                        </select>
                    </div>
                    {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
                    {statements.length === 0 ? (
                        <p className="mt-4 text-sm text-gray-600">{t('admin.none')}</p>
                    ) : (
                        <div className="mt-4 -mx-5 px-5 overflow-x-auto">
                        <table className="w-full min-w-[40rem] text-sm">
                            <thead className="text-xs text-gray-600">
                                <tr>
                                    <th className="py-2 text-start">{t('admin.provider')}</th>
                                    <th className="py-2 text-start">{t('payments.fees.month')}</th>
                                    <th className="py-2 text-end">{t('admin.collected')}</th>
                                    <th className="py-2 text-end">{t('payments.fees.fee')}</th>
                                    <th className="py-2 text-start ps-4">{t('payments.fees.status')}</th>
                                    <th className="py-2" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {statements.map((s) => (
                                    <AdminRow key={s.id} s={s} money={money} detail={open[s.id]}
                                        onToggle={() => toggle(s.id)} onMarkReceived={() => markReceived(s)} />
                                ))}
                            </tbody>
                        </table>
                        </div>
                    )}
                </section>

                <UnpaidJobsPanel fetchJobs={adminAPI.getUnpaidJobs} showOrganization title={t('admin.unpaidTitle')} />
                </>)}
            </div>
        </Layout>
    );
};

const AdminRow = ({ s, money, detail, onToggle, onMarkReceived }) => {
    const { t } = useLanguage();
    return (
        <>
            <tr data-testid={`admin-statement-${s.id}`}>
                <td className="py-2 font-medium text-gray-900">{s.organization_name}</td>
                <td className="py-2 text-gray-700">{formatMonth(s.month)}</td>
                <td className="py-2 text-end text-gray-600">{money(s.collected_agorot)}</td>
                <td className="py-2 text-end font-semibold">{money(s.fee_agorot)}</td>
                <td className="py-2 ps-4">
                    <StatementStatus status={s.status} />
                    {s.paid_reference && (
                        <p className="text-xs text-gray-600 mt-1">{t('admin.reference')}: {s.paid_reference}</p>
                    )}
                </td>
                <td className="py-2 text-end whitespace-nowrap">
                    <span className="inline-flex items-center gap-3">
                        {s.status === 'open' && (
                            <Button size="sm" variant="secondary" onClick={onMarkReceived}>{t('admin.markReceived')}</Button>
                        )}
                        <Button size="sm" variant="ghost" onClick={onToggle}>
                            {detail ? t('payments.fees.hide') : t('payments.fees.details')}
                        </Button>
                    </span>
                </td>
            </tr>
            {detail && (
                <tr>
                    <td colSpan={6} className="pb-3"><StatementLines statement={detail} /></td>
                </tr>
            )}
        </>
    );
};

export default PlatformAdmin;
