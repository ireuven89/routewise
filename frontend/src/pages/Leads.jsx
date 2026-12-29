import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { FiCheck, FiClock, FiInbox, FiMapPin } from 'react-icons/fi';
import Layout from '../components/Layout';
import { ListSkeleton } from '../components/Skeleton';
import LeadResultsList from '../components/LeadResultsList';
import WonLeadsAlert from '../components/WonLeadsAlert';
import { leadsAPI } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { LEADS_POLL_MS } from '../context/LeadResultsContext';
import usePolling from '../hooks/usePolling';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, PageHeader, Textarea, buttonClass, useFeedback } from '../components/ui';
import { formatMoney, formatRelativeDateTime, serviceTypeLabel } from '../utils/format';

const BidForm = ({ leadId, myBid, onSubmitted }) => {
    const { t, language } = useLanguage();
    const { notify } = useFeedback();
    const [price, setPrice] = useState(myBid?.price ?? '');
    const [etaMinutes, setEtaMinutes] = useState(myBid?.eta_minutes ?? '');
    const [message, setMessage] = useState(myBid?.message ?? '');
    const [submitting, setSubmitting] = useState(false);
    const [failed, setFailed] = useState(false);

    const locked = myBid && !['submitted', 'expired'].includes(myBid.status);
    // The provider the customer chose cancelled, so they are asking everyone else again.
    const reopened = myBid?.status === 'expired';

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!price) return;
        setSubmitting(true);
        setFailed(false);
        try {
            await leadsAPI.upsertBid(leadId, {
                price: parseFloat(price),
                eta_minutes: etaMinutes ? parseInt(etaMinutes, 10) : null,
                message,
            });
            notify.success(t('leads.bidSubmitted'));
            onSubmitted();
        } catch {
            setFailed(true);
        } finally {
            setSubmitting(false);
        }
    };

    if (locked) {
        const won = myBid.status === 'awarded';
        return (
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-x-3 gap-y-2">
                <Badge tone={won ? 'success' : 'gray'}>
                    {won && <FiCheck className="w-3 h-3" aria-hidden="true" />}
                    <span>{won ? t('leads.bidAwarded') : t('leads.bidRejected')}</span>
                </Badge>
                <span className="font-semibold text-gray-900 tabular-nums">{formatMoney(myBid.price, language)}</span>
                {won && <Link to="/jobs" className={buttonClass('secondary', 'sm', 'ms-auto')}>{t('leads.openJobs')}</Link>}
            </div>
        );
    }

    return (
        <form onSubmit={handleSubmit} noValidate className="mt-4 pt-4 border-t border-gray-100 space-y-3">
            <h3 className="text-sm font-semibold text-gray-900">{t('leads.yourBid')}</h3>
            {reopened && <Alert tone="info">{t('leads.reopenedHint')}</Alert>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={t('leads.priceLabel')}>
                    <Input type="number" inputMode="decimal" min="0" value={price} onChange={(e) => setPrice(e.target.value)}
                        placeholder={t('leads.pricePlaceholder')} />
                </Field>
                <Field label={t('leads.etaLabel')}>
                    <Input type="number" inputMode="numeric" min="0" value={etaMinutes} onChange={(e) => setEtaMinutes(e.target.value)}
                        placeholder={t('leads.etaPlaceholder')} />
                </Field>
            </div>
            <Field label={t('leads.messageLabel')}>
                <Textarea rows={2} value={message} onChange={(e) => setMessage(e.target.value)} />
            </Field>
            {failed && <Alert>{t('leads.bidError')}</Alert>}
            <Button type="submit" disabled={!price} loading={submitting} className="w-full">
                {submitting ? t('leads.submitting') : myBid && !reopened ? t('leads.updateBid') : t('leads.submitBid')}
            </Button>
        </form>
    );
};

const LeadCard = ({ lead, onSubmitted }) => {
    const { t } = useLanguage();
    const { request, my_bid: myBid } = lead;
    return (
        <Card as="li" className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
                <h2 className="text-base font-semibold text-gray-900">{serviceTypeLabel(t, request.service_type)}</h2>
                {myBid?.status === 'submitted' && <Badge tone="info">{t('leads.bidSubmitted')}</Badge>}
            </div>
            <div className="mt-1.5 space-y-1 text-sm text-gray-600">
                {request.address && (
                    <p className="flex items-center gap-1.5">
                        <FiMapPin className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                        <bdi>{request.address}</bdi>
                    </p>
                )}
                {request.preferred_time && (
                    <p className="flex items-center gap-1.5">
                        <FiClock className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                        {t('leads.wantedFor')} {formatRelativeDateTime(request.preferred_time, t)}
                    </p>
                )}
            </div>
            {request.description && <p className="text-sm text-gray-800 mt-3 mb-auto"><bdi>{request.description}</bdi></p>}
            <BidForm leadId={request.id} myBid={myBid} onSubmitted={onSubmitted} />
        </Card>
    );
};

const Leads = () => {
    const { t } = useLanguage();
    const { organization } = useAuth();
    // Requests are matched by distance, so without an area none can ever arrive.
    const noArea = !!organization && organization.latitude == null;
    const [leads, setLeads] = useState([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);

    const load = async () => {
        try {
            const res = await leadsAPI.getAll();
            setLeads(res.data.leads || []);
            setFailed(false);
        } catch (error) {
            console.error('Failed to load leads:', error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        load();
    }, []);
    usePolling(load, LEADS_POLL_MS);

    return (
        <Layout>
            <PageHeader title={t('leads.title')} subtitle={t('leads.subtitle')} />
            <WonLeadsAlert className="mb-6" />

            {loading ? (
                <ListSkeleton rows={3} />
            ) : failed && leads.length === 0 ? (
                <Card padded={false}><ErrorState onRetry={() => { setLoading(true); load(); }} /></Card>
            ) : leads.length === 0 ? (
                <Card padded={false}>
                    <EmptyState icon={FiInbox} title={t(noArea ? 'leads.noAreaTitle' : 'leads.empty')}
                        hint={t(noArea ? 'leads.noAreaHint' : 'leads.emptyHint')}
                        action={(
                            <Link to="/settings" className={buttonClass(noArea ? 'primary' : 'secondary')}>
                                {t(noArea ? 'leads.setArea' : 'leads.checkArea')}
                            </Link>
                        )} />
                </Card>
            ) : (
                <ul className="grid lg:grid-cols-2 gap-4">
                    {leads.map((lead) => (
                        <LeadCard key={lead.request.id} lead={lead} onSubmitted={load} />
                    ))}
                </ul>
            )}

            <LeadResultsList />
        </Layout>
    );
};

export default Leads;
