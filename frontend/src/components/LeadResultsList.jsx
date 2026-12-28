import { Link } from 'react-router-dom';
import { FiCheck } from 'react-icons/fi';
import { useLanguage } from '../context/LanguageContext';
import { useLeadResults } from '../context/LeadResultsContext';
import { formatDate, formatMoney, serviceTypeLabel } from '../utils/format';
import { Badge, Card, buttonClass } from './ui';
import { jobLink } from './WonLeadsAlert';

const OUTCOMES = {
    won: 'leads.won',
    not_chosen: 'leads.notChosen',
    cancelled_by_us: 'leads.cancelledByUs',
    customer_cancelled: 'leads.customerCancelled',
};

// Offers the customer already decided on in the last 30 days. New wins are left to the alert.
const LeadResultsList = () => {
    const { t, language } = useLanguage();
    const { results } = useLeadResults();
    const decided = results.filter((r) => r.seen);
    if (decided.length === 0) return null;

    return (
        <section className="mt-8">
            <h2 className="text-lg font-semibold text-gray-900">{t('leads.resultsTitle')}</h2>
            <p className="text-sm text-gray-600 mt-0.5 mb-3">{t('leads.resultsHint')}</p>
            <Card padded={false}>
                <ul className="divide-y divide-gray-100">
                    {decided.map((r) => (
                        <li key={r.request_id} className="px-4 sm:px-6 py-4 flex items-center gap-3" data-testid={`result-${r.request_id}`}>
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-gray-900">{serviceTypeLabel(t, r.service_type)}</span>
                                    <Badge tone={r.won ? 'success' : 'gray'}>
                                        {r.won && <FiCheck className="w-3 h-3" aria-hidden="true" />}
                                        {t(OUTCOMES[r.outcome] || 'leads.notChosen')}
                                    </Badge>
                                </div>
                                <p className="text-sm text-gray-600 mt-0.5 break-words">
                                    {r.won && r.customer_name && <><bdi>{r.customer_name}</bdi> · </>}
                                    {r.address && <><bdi>{r.address}</bdi> · </>}
                                    {formatDate(r.decided_at)}
                                </p>
                            </div>
                            <span className="font-semibold text-gray-900 tabular-nums flex-shrink-0">{formatMoney(r.price, language)}</span>
                            {r.won && <Link to={jobLink(r)} className={buttonClass('ghost', 'sm', 'flex-shrink-0')}>{t('leads.openJob')}</Link>}
                        </li>
                    ))}
                </ul>
            </Card>
        </section>
    );
};

export default LeadResultsList;
