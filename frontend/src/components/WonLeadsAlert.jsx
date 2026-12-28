import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FiAward } from 'react-icons/fi';
import { useLanguage } from '../context/LanguageContext';
import { useLeadResults } from '../context/LeadResultsContext';
import { formatMoney, formatRelativeDateTime, serviceTypeLabel } from '../utils/format';
import { Button, Phone, buttonClass, useFeedback } from './ui';

export const jobLink = (result) => (result.job_id ? `/jobs?job=${result.job_id}` : '/jobs');

// "You won a job": stays until someone says they saw it, so a customer who is waiting for a
// call isn't missed. Shows nothing when there is nothing new.
const WonLeadsAlert = ({ className }) => {
    const { t, language } = useLanguage();
    const { notify } = useFeedback();
    const { wins, acknowledge } = useLeadResults();
    const [busyId, setBusyId] = useState(null);

    const confirmSeen = async (id) => {
        setBusyId(id);
        try {
            await acknowledge(id);
        } catch {
            notify.error(t('leads.seenError'));
        } finally {
            setBusyId(null);
        }
    };

    return (
        // Always present, so screen readers announce a win that arrives later.
        <div role="status" className={wins.length > 0 ? className : undefined}>
            {wins.length > 0 && (
                <section className="rounded-2xl border border-success-700/30 bg-success-50 px-5 py-4" data-testid="won-leads">
                    <h2 className="flex items-center gap-2 text-base font-bold text-success-800">
                        <FiAward className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
                        {t(wins.length === 1 ? 'leads.wonTitleOne' : 'leads.wonTitle', { count: wins.length })}
                    </h2>
                    <p className="text-sm text-gray-700 mt-0.5">{t('leads.wonHint')}</p>
                    <ul className="mt-2 divide-y divide-success-700/20">
                        {wins.map((w) => (
                            <li key={w.request_id} className="py-3 last:pb-0 flex flex-col sm:flex-row sm:items-center gap-3">
                                <div className="min-w-0 flex-1 text-sm text-gray-700">
                                    <p className="font-semibold text-gray-900">
                                        {serviceTypeLabel(t, w.service_type)} · <span className="tabular-nums">{formatMoney(w.price, language)}</span>
                                    </p>
                                    <p className="flex flex-wrap items-center gap-x-2">
                                        <bdi>{w.customer_name}</bdi>
                                        <Phone value={w.customer_phone} link className="text-brand font-semibold py-1" />
                                    </p>
                                    {w.address && <p><bdi>{w.address}</bdi></p>}
                                    {w.preferred_time && <p>{t('leads.wantedFor')} {formatRelativeDateTime(w.preferred_time, t)}</p>}
                                </div>
                                <div className="flex gap-2 flex-shrink-0">
                                    <Link to={jobLink(w)} className={buttonClass('primary', 'sm')}>{t('leads.openJob')}</Link>
                                    <Button size="sm" variant="secondary" loading={busyId === w.request_id} onClick={() => confirmSeen(w.request_id)}>
                                        {t('leads.gotIt')}
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
};

export default WonLeadsAlert;
