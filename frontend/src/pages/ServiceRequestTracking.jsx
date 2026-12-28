import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FiCheck, FiClock, FiLink, FiMapPin, FiRefreshCw, FiSearch, FiTool } from 'react-icons/fi';
import { serviceRequestsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import ProviderBadge from '../components/ProviderBadge';
import PublicHeader from '../components/PublicHeader';
import { ListSkeleton } from '../components/Skeleton';
import { Alert, Badge, Button, Card, EmptyState, buttonClass, useFeedback } from '../components/ui';
import { formatDateTime, formatMoney, serviceTypeLabel } from '../utils/format';

// While a request is open, new offers show up without a reload.
const POLL_MS = 25000;

const BidCard = ({ bid, t, language, canAward, onAward, awarding, disabled }) => (
    <li>
        <Card className={bid.status === 'awarded' ? 'border-success-700/40' : undefined}>
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <h3 className="text-base font-semibold text-gray-900 break-words">{bid.organization_name}</h3>
                    <ProviderBadge badge={bid.organization_badge} className="mt-1" />
                    {bid.eta_minutes != null && (
                        <p className="flex items-center gap-1.5 text-sm text-gray-600 mt-1">
                            <FiClock className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                            {t('requestTracking.eta')}: {bid.eta_minutes} {t('requestTracking.minutes')}
                        </p>
                    )}
                </div>
                <p className="text-xl font-bold text-brand tabular-nums flex-shrink-0">{formatMoney(bid.price, language)}</p>
            </div>
            {bid.message && <p className="text-sm text-gray-700 mt-2">{bid.message}</p>}
            {bid.status === 'awarded' && (
                <Badge tone="success" className="mt-3"><FiCheck className="w-3 h-3" aria-hidden="true" />{t('requestTracking.bidChosen')}</Badge>
            )}
            {bid.status === 'rejected' && <Badge className="mt-3">{t('requestTracking.bidNotChosen')}</Badge>}
            {bid.status === 'submitted' && canAward && (
                <Button onClick={() => onAward(bid)} loading={awarding} disabled={disabled} className="w-full mt-4">
                    {awarding ? t('requestTracking.awarding') : t('requestTracking.award')}
                </Button>
            )}
        </Card>
    </li>
);

const RequestSummary = ({ request, t }) => (
    <Card>
        <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            <FiTool className="w-4 h-4 text-gray-500" aria-hidden="true" />
            {serviceTypeLabel(t, request.service_type)}
        </h2>
        {request.description && <p className="text-sm text-gray-700 mt-2"><bdi>{request.description}</bdi></p>}
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-gray-600">
            {request.address && (
                <span className="inline-flex items-center gap-1.5">
                    <FiMapPin className="w-4 h-4 flex-shrink-0" aria-hidden="true" /><bdi>{request.address}</bdi>
                </span>
            )}
            {request.preferred_time && (
                <span className="inline-flex items-center gap-1.5">
                    <FiClock className="w-4 h-4 flex-shrink-0" aria-hidden="true" />{formatDateTime(request.preferred_time)}
                </span>
            )}
        </div>
    </Card>
);

// The link in the address bar is the customer's only way back to this page.
const KeepLink = ({ t }) => {
    const { notify } = useFeedback();
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(window.location.href);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            notify.error(t('requestTracking.copyFailed'));
        }
    };
    return (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-brand-100 bg-brand-50 px-5 py-4">
            <p className="text-sm text-brand-700">{t('requestTracking.keepLink')}</p>
            <Button variant="secondary" onClick={copy} className="flex-shrink-0">
                {copied ? <FiCheck className="w-4 h-4" aria-hidden="true" /> : <FiLink className="w-4 h-4" aria-hidden="true" />}
                <span aria-live="polite">{copied ? t('dashboard.copied') : t('requestTracking.copyLink')}</span>
            </Button>
        </div>
    );
};

const STATUS_KEYS = {
    open: 'requestTracking.statusOpen',
    awarded: 'requestTracking.statusAwarded',
    cancelled: 'requestTracking.statusCancelled',
    provider_cancelled: 'requestTracking.statusProviderCancelled',
};

const ServiceRequestTracking = () => {
    const { token } = useParams();
    const { t, language } = useLanguage();
    const { notify, confirm } = useFeedback();

    const [request, setRequest] = useState(null);
    const [bids, setBids] = useState([]);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [awardingId, setAwardingId] = useState(null);
    const [changing, setChanging] = useState(false); // cancelling or reopening
    const loaded = useRef(false);

    // Resolves to false when it failed. A failed refresh keeps what is already on screen.
    const load = useCallback(async () => {
        try {
            const res = await serviceRequestsAPI.getByToken(token);
            loaded.current = true;
            setRequest(res.data.request);
            setBids(res.data.bids || []);
            setNotFound(false);
            return true;
        } catch {
            if (!loaded.current) setNotFound(true);
            return false;
        } finally {
            setLoading(false);
        }
    }, [token]);

    useEffect(() => {
        load();
    }, [load]);

    const isOpen = request?.status === 'open';
    // After choosing, keep checking too: the provider may cancel.
    const isLive = isOpen || request?.status === 'awarded';
    useEffect(() => {
        if (!isLive || awardingId || changing) return undefined;
        const timer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
        return () => clearInterval(timer);
    }, [isLive, awardingId, changing, load]);

    const refresh = async () => {
        setRefreshing(true);
        if (!(await load())) notify.error(t('requestTracking.refreshFailed'));
        setRefreshing(false);
    };

    const handleAward = async (bid) => {
        const ok = await confirm(
            t('requestTracking.confirmAward', { name: bid.organization_name, price: formatMoney(bid.price, language) }),
            { title: t('requestTracking.confirmAwardTitle'), confirmLabel: t('requestTracking.award') },
        );
        if (!ok) return;
        setAwardingId(bid.id);
        try {
            await serviceRequestsAPI.awardBid(token, bid.id);
        } catch {
            notify.error(t('requestTracking.awardFailed'));
        }
        await load();
        setAwardingId(null);
    };

    const change = async (action, failedKey) => {
        setChanging(true);
        try {
            await action(token);
        } catch {
            notify.error(t(failedKey));
        }
        await load();
        setChanging(false);
    };

    const handleCancel = async () => {
        const ok = await confirm(t('requestTracking.confirmCancel'), {
            title: t('requestTracking.confirmCancelTitle'), danger: true,
            confirmLabel: t('requestTracking.cancelRequest'), cancelLabel: t('requestTracking.keepRequest'),
        });
        if (ok) await change(serviceRequestsAPI.cancel, 'requestTracking.cancelFailed');
    };

    const isOver = request?.status === 'cancelled' || request?.status === 'provider_cancelled';
    const winningBid = bids.find((b) => b.status === 'awarded');

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="bg-gradient-to-b from-brand to-brand-500 pb-8">
                <PublicHeader />
                <div className="max-w-2xl mx-auto px-4 sm:px-6 pt-3 text-center">
                    <h1 className="text-2xl sm:text-3xl font-bold text-white">{t('requestTracking.title')}</h1>
                    {request && (
                        <span className="inline-block mt-3 text-sm font-semibold text-white bg-white/15 px-3 py-1 rounded-full">
                            {STATUS_KEYS[request.status] ? t(STATUS_KEYS[request.status]) : request.status}
                        </span>
                    )}
                </div>
            </div>

            <main className="max-w-2xl mx-auto px-4 sm:px-6 py-6 space-y-6">
                {loading && <ListSkeleton rows={3} label={t('requestTracking.loading')} />}

                {notFound && !loading && (
                    <Card padded={false}>
                        <EmptyState icon={FiSearch} title={t('requestTracking.notFound')} hint={t('requestTracking.notFoundHint')}
                            action={(
                                <div className="flex flex-col sm:flex-row gap-2">
                                    <Button variant="secondary" onClick={() => { setLoading(true); load(); }}>{t('common.retry')}</Button>
                                    <Link to="/find-service" className={buttonClass('primary')}>{t('requestTracking.newRequest')}</Link>
                                </div>
                            )} />
                    </Card>
                )}

                {request && !loading && (
                    <>
                        {request.status === 'awarded' && winningBid && (
                            <Alert tone="success">
                                <p className="font-semibold">{t('requestTracking.awardedTo', { name: winningBid.organization_name })}</p>
                                <p className="font-normal mt-0.5">{t('requestTracking.awardedNext')}</p>
                            </Alert>
                        )}

                        {request.status === 'provider_cancelled' && (
                            <Card>
                                <h2 className="text-base font-semibold text-gray-900">
                                    {winningBid
                                        ? t('requestTracking.providerCancelled', { name: winningBid.organization_name })
                                        : t('requestTracking.statusProviderCancelled')}
                                </h2>
                                <p className="text-sm text-gray-700 mt-1">{t('requestTracking.providerCancelledHint')}</p>
                                <Button className="w-full sm:w-auto mt-4" loading={changing}
                                    onClick={() => change(serviceRequestsAPI.reopen, 'requestTracking.reopenFailed')}>
                                    {t('requestTracking.reopen')}
                                </Button>
                            </Card>
                        )}
                        {request.status === 'cancelled' && (
                            <Card>
                                <p className="text-sm text-gray-700">{t('requestTracking.cancelledHint')}</p>
                                <Link to="/find-service" className={buttonClass('primary', 'md', 'mt-4')}>{t('requestTracking.newRequest')}</Link>
                            </Card>
                        )}

                        <RequestSummary request={request} t={t} />
                        {isOpen && <KeepLink t={t} />}

                        {!isOver && <section>
                            <div className="flex items-center justify-between mb-2">
                                <h2 className="text-base font-semibold text-gray-900">
                                    {t('requestTracking.bidsHeading')}
                                    {bids.length > 0 && <span className="text-gray-600 font-medium"> ({bids.length})</span>}
                                </h2>
                                {isOpen && (
                                    <Button variant="ghost" size="sm" onClick={refresh} loading={refreshing}>
                                        <FiRefreshCw className="w-4 h-4" aria-hidden="true" />
                                        {t('requestTracking.refresh')}
                                    </Button>
                                )}
                            </div>

                            {bids.length === 0 ? (
                                <Card padded={false}>
                                    <EmptyState icon={FiClock} title={t('requestTracking.noBidsYet')}
                                        hint={isOpen ? t('requestTracking.noBidsHint') : undefined} />
                                </Card>
                            ) : (
                                <ul className="space-y-3">
                                    {bids.map((bid) => (
                                        <BidCard
                                            key={bid.id}
                                            bid={bid}
                                            t={t}
                                            language={language}
                                            canAward={isOpen}
                                            awarding={awardingId === bid.id}
                                            disabled={awardingId !== null}
                                            onAward={handleAward}
                                        />
                                    ))}
                                </ul>
                            )}
                        </section>}

                        {isOpen && (
                            <div className="text-center">
                                <Button variant="ghost" onClick={handleCancel} loading={changing} disabled={awardingId !== null}>
                                    {t('requestTracking.cancelRequest')}
                                </Button>
                            </div>
                        )}
                    </>
                )}
            </main>
        </div>
    );
};

export default ServiceRequestTracking;
