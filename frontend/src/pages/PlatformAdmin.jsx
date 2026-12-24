import { useCallback, useEffect, useState } from 'react';
import { format, subMonths } from 'date-fns';
import Layout from '../components/Layout';
import { adminAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';
import { StatementLines, StatementStatus, formatMonth } from '../components/FeeStatementsPanel';
import UnpaidJobsPanel from '../components/UnpaidJobsPanel';

const BRAND = '#1e3a5f';

const ADMIN_ERRORS = {
    'Statements can only be issued for a month that has ended': 'admin.errors.notOver',
    'Fee statement is already paid': 'admin.errors.alreadyPaid',
};
const adminError = (err, t) => t(ADMIN_ERRORS[err?.response?.data?.error] || 'admin.errors.generic');

// RouteWise staff: issue monthly fee statements, record providers' payments, and review
// completed jobs nobody recorded a payment for.
const PlatformAdmin = () => {
    const { t, language } = useLanguage();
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
            alert(adminError(err, t));
        } finally {
            setBusy(false);
        }
    };

    const markReceived = async (s) => {
        const reference = window.prompt(t('admin.referencePrompt'), '');
        if (reference === null) return;
        try {
            await adminAPI.markStatementPaid(s.id, reference.trim());
            await load();
        } catch (err) {
            alert(adminError(err, t));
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
            alert(adminError(err, t));
        }
    };

    if (forbidden) {
        return (
            <Layout>
                <div className="max-w-3xl mx-auto px-4 py-16 text-center text-gray-600">{t('admin.forbidden')}</div>
            </Layout>
        );
    }

    return (
        <Layout>
            <div className="max-w-6xl mx-auto px-4 py-8">
                <h1 className="text-2xl font-bold" style={{ color: BRAND }}>{t('admin.title')}</h1>
                <p className="text-sm text-gray-500 mt-1 mb-6">{t('admin.subtitle')}</p>

                <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <h2 className="text-lg font-semibold" style={{ color: BRAND }}>{t('admin.issueTitle')}</h2>
                    <p className="text-sm text-gray-500 mt-1">{t('admin.issueHint')}</p>
                    <div className="mt-4 flex flex-wrap items-end gap-3">
                        <label className="flex flex-col text-xs text-gray-500">
                            {t('admin.month')}
                            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)}
                                aria-label={t('admin.month')}
                                className="h-9 rounded-lg border border-gray-200 px-2 text-sm" />
                        </label>
                        <button onClick={issue} disabled={busy || !month}
                            className="h-9 rounded-lg px-4 text-sm font-medium text-white disabled:opacity-50"
                            style={{ backgroundColor: BRAND }}>
                            {t('admin.issue')}
                        </button>
                        {notice && <span className="text-sm text-green-700" data-testid="issue-notice">{notice}</span>}
                    </div>
                </section>

                <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <h2 className="text-lg font-semibold" style={{ color: BRAND }}>{t('admin.statements')}</h2>
                        <select value={status} onChange={(e) => setStatus(e.target.value)}
                            aria-label={t('payments.fees.status')}
                            className="h-9 rounded-lg border border-gray-200 px-2 text-sm bg-white">
                            <option value="">{t('admin.allStatuses')}</option>
                            <option value="open">{t('payments.fees.statusNames.open')}</option>
                            <option value="paid">{t('payments.fees.statusNames.paid')}</option>
                        </select>
                    </div>
                    {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
                    {statements.length === 0 ? (
                        <p className="mt-4 text-sm text-gray-400">{t('admin.none')}</p>
                    ) : (
                        <table className="mt-4 w-full text-sm">
                            <thead className="text-xs text-gray-500 uppercase">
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
                    )}
                </section>

                <UnpaidJobsPanel fetchJobs={adminAPI.getUnpaidJobs} showOrganization title={t('admin.unpaidTitle')} />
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
                <td className="py-2 text-end text-gray-500">{money(s.collected_agorot)}</td>
                <td className="py-2 text-end font-semibold">{money(s.fee_agorot)}</td>
                <td className="py-2 ps-4">
                    <StatementStatus status={s.status} />
                    {s.paid_reference && (
                        <p className="text-xs text-gray-400 mt-1">{t('admin.reference')}: {s.paid_reference}</p>
                    )}
                </td>
                <td className="py-2 text-end whitespace-nowrap">
                    <span className="inline-flex items-center gap-3">
                        {s.status === 'open' && (
                            <button onClick={onMarkReceived} className="text-xs font-medium text-green-700 hover:text-green-900">
                                {t('admin.markReceived')}
                            </button>
                        )}
                        <button onClick={onToggle} className="text-xs font-medium text-[#1e3a5f] hover:opacity-70">
                            {detail ? t('payments.fees.hide') : t('payments.fees.details')}
                        </button>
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
