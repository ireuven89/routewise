import { useState, useEffect } from 'react';
import { FaMapMarkerAlt, FaShekelSign } from 'react-icons/fa';
import { FiMapPin } from 'react-icons/fi';
import Layout from '../components/Layout';
import InsuranceCard from '../components/InsuranceCard';
import GooglePlacesAutocomplete from '../components/GooglePlacesAutocomplete';
import { organizationAPI } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import CityPicker from '../components/CityPicker';
import useCities from '../hooks/useCities';
import useGoogleMapsKey from '../hooks/useGoogleMapsKey';
import { Alert, Button, Card, CardHeader, Field, Input, PageHeader, useFeedback } from '../components/ui';

const DEFAULT_RADIUS_KM = 20;
const numberOrNull = (value) => (value === '' ? null : parseFloat(value));

// Without Google address search: the business picks its town, and distances are measured from
// the town's centre. onPick gets a location, or null when what is typed isn't a chosen town.
const TownField = ({ hasSaved, error, onPick, onType }) => {
    const { t, language } = useLanguage();
    const { cities, failed } = useCities();
    const [city, setCity] = useState(null);

    if (failed) return <p className="text-sm text-gray-600">{t('settings.serviceArea.mapsOff')}</p>;
    return (
        <Field label={t(hasSaved ? 'settings.serviceArea.changeTown' : 'findService.city')} error={error}
            hint={t('settings.serviceArea.townHint')}>
            <CityPicker cities={cities} value={city} onTextChange={onType} onChange={(chosen) => {
                setCity(chosen);
                onPick(chosen && {
                    latitude: chosen.latitude, longitude: chosen.longitude,
                    address: chosen[language], formattedAddress: chosen[language],
                });
            }} />
        </Field>
    );
};

const ServiceAreaForm = () => {
    const { organization, refreshProfile } = useAuth();
    const { t } = useLanguage();
    const { notify } = useFeedback();
    const googleMapsKey = useGoogleMapsKey();
    const [picked, setPicked] = useState(null); // a newly chosen address
    const [radius, setRadius] = useState(null); // null until edited: shows the saved value
    const [typedTown, setTypedTown] = useState('');
    const [townError, setTownError] = useState('');
    const [saves, setSaves] = useState(0); // clears the town field after a save
    const [saving, setSaving] = useState(false);

    const savedRadius = organization?.service_radius_km || DEFAULT_RADIUS_KM;
    // The radius can change on its own: the saved address is sent back with it.
    const saved = organization?.latitude != null && organization?.longitude != null ? {
        latitude: organization.latitude,
        longitude: organization.longitude,
        address: organization.address,
        placeId: organization.google_place_id,
        formattedAddress: organization.formatted_address,
        components: organization.address_components,
    } : null;
    const location = picked || saved;

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (typedTown.trim() && !picked) {
            // Saving now would quietly keep the old address.
            setTownError(t('settings.serviceArea.chooseTown'));
            return;
        }
        if (!location) return;
        setSaving(true);
        try {
            await organizationAPI.updateServiceArea({
                latitude: location.latitude,
                longitude: location.longitude,
                address: location.address,
                google_place_id: location.placeId,
                formatted_address: location.formattedAddress,
                address_components: location.components,
                service_radius_km: parseFloat(radius ?? savedRadius) || DEFAULT_RADIUS_KM,
            });
            await refreshProfile?.();
            setPicked(null);
            setRadius(null);
            setTypedTown('');
            setSaves((n) => n + 1);
            notify.success(t('settings.saved'));
        } catch {
            notify.error(t('settings.saveError'));
        } finally {
            setSaving(false);
        }
    };

    const shownAddress = picked?.formattedAddress || organization?.formatted_address || organization?.address;

    return (
        <Card>
            <form onSubmit={handleSubmit} noValidate>
                <CardHeader icon={FaMapMarkerAlt} title={t('settings.serviceArea.title')} subtitle={t('settings.serviceArea.hint')} />
                <div className="mt-5 space-y-4">
                    <div>
                        <p className="text-sm font-medium text-gray-700 mb-1.5">{t('settings.serviceArea.address')}</p>
                        {shownAddress && (
                            <p className="flex items-center gap-2 text-sm text-gray-900 mb-2">
                                <FiMapPin className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                <bdi>{shownAddress}</bdi>
                            </p>
                        )}
                        {googleMapsKey === null && <div className="h-11 rounded-xl border border-gray-200 bg-gray-50 animate-pulse" />}
                        {googleMapsKey && (
                            <GooglePlacesAutocomplete apiKey={googleMapsKey} onChange={setPicked}
                                placeholder={t(shownAddress ? 'settings.serviceArea.changeAddress' : 'settings.serviceArea.addressPlaceholder')} />
                        )}
                        {googleMapsKey === '' && (
                            <TownField key={saves} hasSaved={!!shownAddress} error={townError}
                                onPick={(chosen) => { setPicked(chosen); setTownError(''); }}
                                onType={(text) => { setTypedTown(text); setTownError(''); }} />
                        )}
                    </div>
                    <Field label={`${t('settings.serviceArea.radius')} (${t('settings.radiusUnit')})`} className="sm:max-w-[12rem]">
                        <Input type="number" inputMode="numeric" min="1" max="500" value={radius ?? savedRadius}
                            onChange={(e) => setRadius(e.target.value)} />
                    </Field>
                    <div className="flex justify-end">
                        <Button type="submit" loading={saving} disabled={!location && !typedTown.trim()} className="w-full sm:w-auto">
                            {saving ? t('settings.saving') : t('settings.serviceArea.save')}
                        </Button>
                    </div>
                </div>
            </form>
        </Card>
    );
};

const PRICE_FIELDS = ['visit_fee', 'repair_estimate_min', 'repair_estimate_max'];

const PricingForm = () => {
    const { organization, refreshProfile } = useAuth();
    const { t } = useLanguage();
    const { notify } = useFeedback();
    const [edited, setEdited] = useState({}); // only what was typed; the rest shows saved values
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    const valueOf = (name) => edited[name] ?? organization?.[name] ?? '';
    const fieldProps = (name) => ({
        type: 'number',
        inputMode: 'decimal',
        min: '0',
        value: valueOf(name),
        onChange: (e) => { setEdited((prev) => ({ ...prev, [name]: e.target.value })); setError(''); },
    });

    const handleSubmit = async (e) => {
        e.preventDefault();
        const offer = Object.fromEntries(PRICE_FIELDS.map((name) => [name, numberOrNull(valueOf(name))]));
        if (offer.repair_estimate_min != null && offer.repair_estimate_max != null
            && offer.repair_estimate_min > offer.repair_estimate_max) {
            setError(t('settings.pricing.rangeError'));
            return;
        }
        setSaving(true);
        try {
            await organizationAPI.updateServiceOffer(offer);
            await refreshProfile?.();
            setEdited({});
            notify.success(t('settings.saved'));
        } catch {
            notify.error(t('settings.saveError'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Card>
            <form onSubmit={handleSubmit} noValidate>
                <CardHeader icon={FaShekelSign} title={t('settings.pricing.title')} subtitle={t('settings.pricing.hint')} />
                <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <Field label={`${t('settings.pricing.visitFee')} (₪)`}><Input {...fieldProps('visit_fee')} /></Field>
                    <Field label={`${t('settings.pricing.repairMin')} (₪)`}><Input {...fieldProps('repair_estimate_min')} /></Field>
                    <Field label={`${t('settings.pricing.repairMax')} (₪)`} error={error}><Input {...fieldProps('repair_estimate_max')} /></Field>
                </div>
                <div className="mt-4 flex justify-end">
                    {/* Without the saved values, saving would clear the prices that aren't shown. */}
                    <Button type="submit" loading={saving} disabled={!organization} className="w-full sm:w-auto">
                        {saving ? t('settings.saving') : t('settings.pricing.save')}
                    </Button>
                </div>
            </form>
        </Card>
    );
};

const OrganizationSettings = () => {
    const { organization, refreshProfile } = useAuth();
    const { t } = useLanguage();
    const [checked, setChecked] = useState(false);

    // Start from what is saved on the server, not from what this browser remembers.
    useEffect(() => {
        let live = true;
        Promise.resolve(refreshProfile?.()).finally(() => { if (live) setChecked(true); });
        return () => { live = false; };
    }, [refreshProfile]);

    return (
        <Layout>
            <div className="max-w-2xl mx-auto">
                <PageHeader title={t('settings.title')} />
                {checked && !organization && <Alert className="mb-6">{t('settings.loadFailed')}</Alert>}
                <div className="space-y-6">
                    <ServiceAreaForm />
                    <PricingForm />
                    <InsuranceCard />
                </div>
            </div>
        </Layout>
    );
};

export default OrganizationSettings;
