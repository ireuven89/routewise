import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { useLanguage } from '../context/LanguageContext';
import { formatAgorot } from '../utils/money';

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
            <h2 className="text-lg font-semibold text-gray-900">{title || t('payments.unpaid.title')}</h2>
            <p className="text-sm text-gray-600 mt-1">{t('payments.unpaid.subtitle', { days: data.after_days })}</p>
            {jobs.length === 0 ? (
                <p className="mt-4 text-sm text-gray-600">{t('payments.unpaid.none')}</p>
            ) : (
                <div className="mt-4 -mx-5 px-5 overflow-x-auto">
                <table className={`w-full text-sm ${showOrganization ? 'min-w-[36rem]' : ''}`}>
                    <thead className="text-xs text-gray-600">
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
                                <td className="py-2 pe-3">
                                    <p className="font-medium text-gray-900">{j.title}</p>
                                    <p className="text-xs text-gray-600">{j.customer_name}</p>
                                </td>
                                <td className="py-2 text-gray-600">{format(new Date(j.completed_at), 'dd/MM/yyyy')}</td>
                                <td className="py-2 text-end font-semibold">{formatAgorot(j.price_agorot, language)}</td>
                                <td className="py-2 ps-4 text-gray-600">
                                    {j.payment_status
                                        ? t(`payments.statusNames.${j.payment_status}`)
                                        : t('payments.unpaid.noRequest')}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                </div>
            )}
        </section>
    );
};

export default UnpaidJobsPanel;
