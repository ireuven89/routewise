import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';

const BRAND = '#1e3a5f';

// Audit flag: completed, priced jobs with no payment marked paid after a few days.
// fetchJobs returns the API response ({ after_days, jobs }); showOrganization adds a
// provider column (the platform admin view); hideWhenEmpty renders nothing when no job is
// flagged.
const UnpaidJobsPanel = ({ fetchJobs, showOrganization = false, title, hideWhenEmpty = false }) => {
    const { t, language } = useLanguage();
    const [data, setData] = useState(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let live = true;
        fetchJobs()
            .then((res) => live && setData(res.data))
            .catch((err) => {
                console.error('Failed to load unpaid jobs:', err);
                if (live) setFailed(true);
            });
        return () => { live = false; };
    }, [fetchJobs]);

    if (failed || !data) return null;
    const jobs = data.jobs || [];
    if (hideWhenEmpty && jobs.length === 0) return null;

    return (
        <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5" data-testid="unpaid-jobs-panel">
            <h2 className="text-lg font-semibold" style={{ color: BRAND }}>{title || t('payments.unpaid.title')}</h2>
            <p className="text-sm text-gray-500 mt-1">{t('payments.unpaid.subtitle', { days: data.after_days })}</p>
            {jobs.length === 0 ? (
                <p className="mt-4 text-sm text-gray-400">{t('payments.unpaid.none')}</p>
            ) : (
                <table className="mt-4 w-full text-sm">
                    <thead className="text-xs text-gray-500 uppercase">
                        <tr>
                            {showOrganization && <th className="py-2 text-start">{t('admin.provider')}</th>}
                            <th className="py-2 text-start">{t('payments.columns.job')}</th>
                            <th className="py-2 text-start">{t('payments.unpaid.completed')}</th>
                            <th className="py-2 text-end">{t('payments.unpaid.price')}</th>
                            <th className="py-2 text-start ps-4">{t('payments.unpaid.payment')}</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                        {jobs.map((j) => (
                            <tr key={j.job_id} data-testid={`unpaid-job-${j.job_id}`}>
                                {showOrganization && <td className="py-2 text-gray-700">{j.organization_name}</td>}
                                <td className="py-2">
                                    <p className="font-medium text-gray-900">{j.title}</p>
                                    <p className="text-xs text-gray-400">{j.customer_name}</p>
                                </td>
                                <td className="py-2 text-gray-500">{format(new Date(j.completed_at), 'dd/MM/yyyy')}</td>
                                <td className="py-2 text-end font-semibold">{formatAgorot(j.price_agorot, language)}</td>
                                <td className="py-2 ps-4 text-gray-500">
                                    {j.payment_status
                                        ? t(`payments.statusNames.${j.payment_status}`)
                                        : t('payments.unpaid.noRequest')}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
};

export default UnpaidJobsPanel;
