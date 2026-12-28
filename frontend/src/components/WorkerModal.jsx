import { useState, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import GooglePlacesAutocomplete from './GooglePlacesAutocomplete';
import useGoogleMapsKey from '../hooks/useGoogleMapsKey';
import { formatPhone, splitPhone, COUNTRY_CODES } from '../utils/phone';
import { industryLabels } from '../utils/industry';
import { Button, Field, Input, Modal, PhoneInput } from './ui';

export { COUNTRY_CODES, splitPhone };

const WorkerModal = ({ worker, onSave, onClose }) => {
    const { t } = useLanguage();
    const { organization } = useAuth();
    const labels = industryLabels(t, organization?.industry);

    const { countryCode: existingCode, phoneNumber: existingNumber } = splitPhone(worker?.phone);

    const [formData, setFormData] = useState({
        name: worker?.name || '',
        email: worker?.email || '',
        countryCode: existingCode,
        phoneNumber: existingNumber,
        role: worker?.role || '', // not shown: the API doesn't store it yet
        is_active: worker?.is_active !== undefined ? worker.is_active : true,
        home_address: worker?.home_address || '',
        home_latitude: worker?.home_latitude || null,
        home_longitude: worker?.home_longitude || null,
        home_google_place_id: worker?.home_google_place_id || '',
        home_formatted_address: worker?.home_formatted_address || '',
        home_address_components: worker?.home_address_components || null,
    });
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);
    const googleMapsKey = useGoogleMapsKey();

    const set = (name, value) => {
        setFormData((prev) => ({ ...prev, [name]: value }));
        if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    };
    const handleChange = (e) => set(e.target.name, e.target.type === 'checkbox' ? e.target.checked : e.target.value);

    const handleHomeAddressSelect = useCallback((addressData) => {
        setFormData((prev) => ({
            ...prev,
            home_address: addressData.address || addressData.formattedAddress || '',
            home_latitude: addressData.latitude || null,
            home_longitude: addressData.longitude || null,
            home_google_place_id: addressData.placeId || '',
            home_formatted_address: addressData.formattedAddress || '',
            home_address_components: addressData.components || null,
        }));
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = {};
        if (!formData.name.trim()) next.name = t('workers.nameRequired');
        if (!formData.phoneNumber.trim()) next.phoneNumber = t('workers.phoneRequired');
        setErrors(next);
        if (Object.keys(next).length) return;

        const payload = {
            name: formData.name.trim(),
            email: formData.email,
            phone: formatPhone(formData.countryCode, formData.phoneNumber),
            role: formData.role,
            is_active: formData.is_active,
            home_address: formData.home_address,
            home_latitude: formData.home_latitude,
            home_longitude: formData.home_longitude,
            home_google_place_id: formData.home_google_place_id,
            home_formatted_address: formData.home_formatted_address,
            home_address_components: formData.home_address_components,
        };
        setSaving(true);
        try {
            await onSave(payload);
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={worker ? labels.editWorker : labels.addWorker}
            onClose={onClose}
            onSubmit={handleSubmit}
            closeLabel={t('common.close')}
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('workers.cancel')}</Button>
                    <Button type="submit" loading={saving}>
                        {worker ? t('workers.save') : labels.addWorker}
                    </Button>
                </>
            )}
        >
            <div className="space-y-4">
                <Field label={t('workers.name')} required error={errors.name}>
                    <Input name="name" value={formData.name} onChange={handleChange} autoComplete="name" />
                </Field>

                <Field label={t('workers.phone')} required error={errors.phoneNumber}>
                    <PhoneInput
                        countryCode={formData.countryCode}
                        number={formData.phoneNumber}
                        onCountryChange={(v) => set('countryCode', v)}
                        onNumberChange={(v) => set('phoneNumber', v)}
                        countryLabel={t('common.countryCode')}
                        placeholder={t('workers.phonePlaceholder')}
                    />
                </Field>

                <Field label={t('workers.email')}>
                    <Input type="email" name="email" value={formData.email} onChange={handleChange} autoComplete="email" />
                </Field>

                <Field label={t('workers.homeAddress')} hint={t('workers.homeAddressHelp')}>
                    {googleMapsKey ? (
                        <GooglePlacesAutocomplete
                            onChange={handleHomeAddressSelect}
                            placeholder={formData.home_address || t('workers.homeAddressPlaceholder')}
                            apiKey={googleMapsKey}
                        />
                    ) : (
                        <Input name="home_address" value={formData.home_address} onChange={handleChange}
                            placeholder={t('workers.homeAddressPlaceholder')} />
                    )}
                </Field>

                {/* New technicians are always created active; it can be turned off when editing. */}
                {worker && (
                    <label className="flex items-center gap-3 min-h-[44px] cursor-pointer">
                        <input
                            type="checkbox"
                            name="is_active"
                            checked={formData.is_active}
                            onChange={handleChange}
                            className="w-5 h-5 rounded border-gray-300 accent-brand"
                        />
                        <span className="text-sm text-gray-700">{t('workers.activeToggle')}</span>
                    </label>
                )}
            </div>
        </Modal>
    );
};

export default WorkerModal;
