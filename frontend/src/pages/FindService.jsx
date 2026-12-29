import { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { FiCheckCircle, FiCrosshair, FiDroplet, FiMapPin, FiPhone, FiSearch, FiSend, FiWind, FiZap } from 'react-icons/fi';
import { providersAPI, publicConfigAPI, serviceRequestsAPI } from '../api/client';
import { otherCityInAddress, withCity } from '../utils/cities';
import useCities from '../hooks/useCities';
import useSubmitKey from '../hooks/useSubmitKey';
import { useLanguage } from '../context/LanguageContext';
import CityPicker from '../components/CityPicker';
import GooglePlacesAutocomplete from '../components/GooglePlacesAutocomplete';
import ProviderBadge from '../components/ProviderBadge';
import PublicHeader from '../components/PublicHeader';
import { ListSkeleton } from '../components/Skeleton';
import { Alert, Avatar, Button, Card, EmptyState, Field, Input, Modal, Textarea, buttonClass } from '../components/ui';
import cx from '../components/ui/cx';
import { loadGoogleMapsScript } from '../utils/googleMaps';
import { formatMoney, formatMoneyRange } from '../utils/format';
import { telHref } from '../utils/phone';

// Read-only preview card: a "who's nearby" look before posting. Requests go to every
// provider in the area through the job post below, not to one of them.
const ProviderCard = ({ provider, t, language }) => {
    const hasEstimate = provider.repair_estimate_min != null || provider.repair_estimate_max != null;
    const estimate = hasEstimate && formatMoneyRange(provider.repair_estimate_min, provider.repair_estimate_max, language);
    return (
        <li>
            <Card>
                <div className="flex items-start gap-3 sm:gap-4">
                    <Avatar name={provider.name} />
                    <div className="min-w-0 flex-1">
                        <h3 className="text-base font-semibold text-gray-900 break-words"><bdi>{provider.name}</bdi></h3>
                        <ProviderBadge badge={provider.badge} className="mt-1" />
                        <p className="text-sm text-gray-600 mt-0.5">
                            {provider.distance_km.toFixed(1)} {t('findService.away')}
                            {provider.address && <> · <bdi>{provider.address}</bdi></>}
                        </p>
                    </div>
                    <a href={telHref(provider.phone)} className={buttonClass('secondary', 'md', 'flex-shrink-0')}>
                        <FiPhone className="w-4 h-4" aria-hidden="true" />
                        {t('findService.call')}
                    </a>
                </div>
                {(provider.visit_fee != null || estimate) && (
                    <dl className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap gap-x-10 gap-y-3">
                        {provider.visit_fee != null && (
                            <div>
                                <dt className="text-sm text-gray-600">{t('findService.visitFee')}</dt>
                                <dd className="font-bold text-gray-900 tabular-nums">{formatMoney(provider.visit_fee, language)}</dd>
                            </div>
                        )}
                        {estimate && (
                            <div>
                                <dt className="text-sm text-gray-600">{t('findService.repairEstimate')}</dt>
                                <dd className="font-bold text-gray-900 tabular-nums">{estimate}</dd>
                            </div>
                        )}
                    </dl>
                )}
            </Card>
        </li>
    );
};

// Posts the job to every provider in the area and, on success, opens the customer's
// tracking page where offers will appear.
const PostJobModal = ({ serviceType, description, requestedTime, location, address, submitKey, t, onClose }) => {
    const { language } = useLanguage();
    const navigate = useNavigate();
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [status, setStatus] = useState(null); // null | 'loading' | 'error'
    const ready = !!name.trim() && !!phone.trim();

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!ready || status === 'loading') return;
        setStatus('loading');
        try {
            const payload = {
                service_type: serviceType,
                description: description.trim(),
                customer_name: name.trim(),
                customer_phone: phone.trim(),
                latitude: location.latitude,
                longitude: location.longitude,
                address,
                language, // for the texts we send them
                // The API needs a full timestamp; the picker gives local time without a zone.
                preferred_time: requestedTime ? new Date(requestedTime).toISOString() : null,
            };
            const res = await serviceRequestsAPI.create({ ...payload, idempotency_key: submitKey(payload) });
            navigate(`/find-service/requests/${res.data.access_token}`);
        } catch {
            setStatus('error');
        }
    };

    return (
        <Modal
            title={t('findService.postJob')}
            subtitle={t('findService.postJobSub')}
            closeLabel={t('common.close')}
            size="sm"
            onClose={status === 'loading' ? undefined : onClose}
            onSubmit={handleSubmit}
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose} disabled={status === 'loading'}>{t('findService.cancelRequest')}</Button>
                    <Button type="submit" disabled={!ready} loading={status === 'loading'}>
                        {status === 'loading' ? t('findService.sending') : t('findService.sendRequest')}
                    </Button>
                </>
            )}
        >
            <div className="space-y-4">
                <Field label={t('findService.yourName')} required>
                    <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
                        placeholder={t('findService.namePlaceholder')} />
                </Field>
                <Field label={t('findService.yourPhone')} required hint={t('findService.phoneHint')}>
                    <Input type="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel"
                        placeholder="050-123-4567" />
                </Field>
                {status === 'error' && <Alert>{t('findService.requestError')}</Alert>}
            </div>
        </Modal>
    );
};

const SERVICE_TYPES = [
    { value: 'hvac', icon: FiWind, labelKey: 'findService.hvac' },
    { value: 'plumbing', icon: FiDroplet, labelKey: 'findService.plumbing' },
    { value: 'electrical', icon: FiZap, labelKey: 'findService.electrical' },
];

// Without address autocomplete: the address is typed, and the city (or the browser's location,
// which people often block) tells us which providers are nearby.
const ManualAddress = ({ t, language, address, location, onAddress, onLocated }) => {
    const [state, setState] = useState(null); // null | 'locating' | 'failed'
    const { cities } = useCities();
    const otherCity = otherCityInAddress(cities, address, location?.city);

    const locate = () => {
        if (!navigator.geolocation) {
            setState('failed');
            return;
        }
        setState('locating');
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                setState(null);
                onLocated({ latitude: coords.latitude, longitude: coords.longitude });
            },
            () => setState('failed'),
            { timeout: 15000 },
        );
    };

    return (
        <div className="space-y-2">
            <Field label={t('findService.yourAddress')}>
                <Input value={address} onChange={(e) => onAddress(e.target.value)} autoComplete="street-address"
                    placeholder={t('findService.addressPlaceholder')} />
            </Field>
            <Field label={t('findService.city')}>
                <CityPicker cities={cities} value={location?.city || null} onChange={(city) => {
                    setState(null);
                    onLocated(city && { latitude: city.latitude, longitude: city.longitude, city });
                }} />
            </Field>
            {otherCity && (
                <Alert tone="warning">{t('findService.otherCity', { typed: otherCity[language], chosen: location.city[language] })}</Alert>
            )}
            {location?.city ? null : location ? (
                <p role="status" className="flex items-center gap-1.5 min-h-[2.75rem] sm:min-h-[2.5rem] text-sm font-medium text-success-700">
                    <FiCheckCircle className="w-4 h-4" aria-hidden="true" />{t('findService.located')}
                </p>
            ) : (
                <Button variant="secondary" onClick={locate} loading={state === 'locating'} className="w-full">
                    <FiCrosshair className="w-4 h-4" aria-hidden="true" />{t('findService.useMyLocation')}
                </Button>
            )}
            {state === 'failed' && <p role="alert" className="text-sm font-medium text-danger-700">{t('findService.locationFailed')}</p>}
        </div>
    );
};

const FindService = () => {
    const { t, language } = useLanguage();
    const submitKey = useSubmitKey(); // kept here so closing and reopening the form keeps the key

    const [maps, setMaps] = useState({ state: 'loading' }); // loading | ready (with key) | off
    const [location, setLocation] = useState(null);
    const [address, setAddress] = useState('');
    const [requestedTime, setRequestedTime] = useState('');
    const [description, setDescription] = useState('');
    const [providers, setProviders] = useState([]);
    const [loading, setLoading] = useState(false);
    const [searched, setSearched] = useState(false);
    const [error, setError] = useState(false);
    // The home page links here with a service already chosen (?service=plumbing).
    const [params] = useSearchParams();
    const [serviceType, setServiceType] = useState(() => (
        SERVICE_TYPES.some((s) => s.value === params.get('service')) ? params.get('service') : ''));
    const [showPostJob, setShowPostJob] = useState(false);

    useEffect(() => {
        let live = true;
        publicConfigAPI.getGoogleMaps()
            .then(async (res) => {
                if (!res.data.enabled || !res.data.api_key) throw new Error('maps off');
                await loadGoogleMapsScript(res.data.api_key);
                if (live) setMaps({ state: 'ready', key: res.data.api_key });
            })
            .catch(() => { if (live) setMaps({ state: 'off' }); });
        return () => { live = false; };
    }, []);

    const handleSearch = async () => {
        if (!location) return;
        setLoading(true);
        setSearched(true);
        setError(false);
        try {
            const res = await providersAPI.search(location.latitude, location.longitude, serviceType);
            setProviders(res.data.providers || []);
        } catch {
            setError(true);
            setProviders([]);
        } finally {
            setLoading(false);
        }
    };

    const handleLocationChange = (loc) => {
        setLocation(loc);
        setAddress(loc?.address || '');
    };

    // Providers need a real address to come to, not only coordinates.
    const hasAddress = !!location && !!address.trim();
    const canPostJob = hasAddress && !!serviceType;
    const missing = !serviceType ? 'findService.missingService' : !hasAddress ? 'findService.missingAddress' : null;

    return (
        <div className="min-h-screen bg-gray-50">
            <div className="bg-gradient-to-b from-brand to-brand-500 pb-24">
                <PublicHeader>
                    <Link to="/login" className="inline-flex items-center h-11 sm:h-10 px-2.5 rounded-lg text-sm font-medium text-white/90 hover:text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                        {t('findService.forProviders')}
                    </Link>
                </PublicHeader>
                <div className="max-w-3xl mx-auto px-4 sm:px-6 pt-5 sm:pt-8 text-center">
                    <h1 className="text-3xl sm:text-4xl font-bold text-white leading-tight">{t('findService.title')}</h1>
                    <p className="text-base sm:text-lg text-white/90 mt-3">{t('findService.subtitle')}</p>
                </div>
            </div>

            <main className="max-w-3xl mx-auto px-4 sm:px-6 -mt-16 pb-12">
                <div className="bg-white rounded-2xl shadow-lg p-5 sm:p-6 space-y-5">
                    <fieldset>
                        <legend className="block text-sm font-medium text-gray-700 mb-1.5">{t('findService.serviceTypeLabel')}</legend>
                        <div className="grid grid-cols-3 gap-2 sm:gap-3">
                            {SERVICE_TYPES.map(({ value, icon: Icon, labelKey }) => {
                                const selected = serviceType === value;
                                return (
                                    <button
                                        key={value}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() => setServiceType(value)}
                                        className={cx(
                                            'flex flex-col items-center justify-center gap-2 py-4 px-1 rounded-xl border text-sm font-semibold transition-colors',
                                            'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1',
                                            selected ? 'border-brand bg-brand text-white' : 'border-gray-300 bg-white text-gray-800 hover:bg-gray-50',
                                        )}
                                    >
                                        <Icon className="w-6 h-6" aria-hidden="true" />
                                        {t(labelKey)}
                                    </button>
                                );
                            })}
                        </div>
                    </fieldset>

                    <Field label={t('findService.problemLabel')}>
                        <Textarea value={description} onChange={(e) => setDescription(e.target.value)}
                            placeholder={t('findService.problemPlaceholder')} />
                    </Field>

                    <div className="grid sm:grid-cols-2 gap-5 sm:gap-4 items-start">
                        {maps.state === 'off' ? (
                            <ManualAddress t={t} language={language} address={address} location={location} onAddress={setAddress} onLocated={setLocation} />
                        ) : (
                            <div>
                                <span className="block text-sm font-medium text-gray-700 mb-1.5">{t('findService.yourAddress')}</span>
                                {maps.state === 'ready' ? (
                                    <GooglePlacesAutocomplete apiKey={maps.key} onChange={handleLocationChange}
                                        placeholder={t('findService.addressPlaceholder')} />
                                ) : (
                                    <div className="h-11 rounded-xl border border-gray-200 bg-gray-50 animate-pulse" />
                                )}
                                {location && address && (
                                    <p className="mt-1.5 flex items-center gap-1.5 text-sm text-success-700">
                                        <FiMapPin className="w-4 h-4 flex-shrink-0" aria-hidden="true" /><bdi>{address}</bdi>
                                    </p>
                                )}
                            </div>
                        )}
                        <Field label={t('findService.preferredTime')}>
                            <Input type="datetime-local" value={requestedTime} onChange={(e) => setRequestedTime(e.target.value)} />
                        </Field>
                    </div>

                    <div className="space-y-2">
                        <Button onClick={() => setShowPostJob(true)} disabled={!canPostJob} variant="accent" className="w-full"
                            aria-describedby={missing ? 'post-job-missing' : undefined}>
                            <FiSend className="w-4 h-4 rtl:-scale-x-100" aria-hidden="true" />
                            {t('findService.postJobBtn')}
                        </Button>
                        {missing && <p id="post-job-missing" className="text-sm text-gray-600 text-center">{t(missing)}</p>}
                        <Button onClick={handleSearch} disabled={!location || !serviceType} loading={loading} variant="ghost" className="w-full">
                            <FiSearch className="w-4 h-4" aria-hidden="true" />
                            {loading ? t('findService.searching') : t('findService.previewBtn')}
                        </Button>
                    </div>
                </div>

                <ul className="py-6 flex flex-wrap justify-center gap-x-8 gap-y-2 text-sm text-gray-700">
                    {['badge1', 'badge2', 'badge3'].map((key) => (
                        <li key={key} className="flex items-center gap-2">
                            <FiCheckCircle className="w-4 h-4 text-success-700" aria-hidden="true" />
                            {t(`findService.${key}`)}
                        </li>
                    ))}
                </ul>

                <section aria-live="polite">
                    {error && <Alert>{t('findService.searchError')}</Alert>}
                    {loading && <ListSkeleton rows={3} />}
                    {searched && !loading && !error && (
                        providers.length === 0 ? (
                            <Card padded={false}>
                                <EmptyState icon={FiSearch} title={t('findService.noResults')} />
                            </Card>
                        ) : (
                            <>
                                <h2 className="text-base font-semibold text-gray-900 mb-3">
                                    {providers.length === 1 ? t('findService.resultsFoundOne') : `${providers.length} ${t('findService.resultsFound')}`}
                                </h2>
                                <ul className="space-y-3">
                                    {providers.map((provider) => (
                                        <ProviderCard key={provider.id} provider={provider} t={t} language={language} />
                                    ))}
                                </ul>
                            </>
                        )
                    )}
                </section>
            </main>

            <footer className="border-t border-gray-200 py-6 text-center text-sm text-gray-600">{t('footer.copyright')}</footer>

            {showPostJob && (
                <PostJobModal
                    submitKey={submitKey}
                    serviceType={serviceType}
                    description={description}
                    requestedTime={requestedTime}
                    location={location}
                    address={withCity(address, location?.city, language)}
                    t={t}
                    onClose={() => setShowPostJob(false)}
                />
            )}
        </div>
    );
};

export default FindService;
