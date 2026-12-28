import { useState, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import GooglePlacesAutocomplete from './GooglePlacesAutocomplete';
import useGoogleMapsKey from '../hooks/useGoogleMapsKey';
import { formatPhone, splitPhone } from '../utils/phone';
import { Button, Field, Input, Modal, PhoneInput, Textarea } from './ui';

const CustomerModal = ({ customer, onSave, onClose }) => {
    const { t } = useLanguage();
    const existing = splitPhone(customer?.phone);
    const [formData, setFormData] = useState({
        name: customer?.name || '',
        email: customer?.email || '',
        countryCode: existing.countryCode,
        phoneNumber: existing.phoneNumber,
        address: customer?.address || '',
        notes: customer?.notes || '',
        latitude: customer?.latitude || null,
        longitude: customer?.longitude || null,
        google_place_id: customer?.google_place_id || '',
        formatted_address: customer?.formatted_address || '',
        address_components: customer?.address_components || null,
    });
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);
    const googleMapsKey = useGoogleMapsKey();

    const set = (name, value) => {
        setFormData((prev) => ({ ...prev, [name]: value }));
        if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    };
    const handleChange = (e) => set(e.target.name, e.target.value);

    const handleAddressSelect = useCallback((addressData) => {
        setFormData((prev) => ({
            ...prev,
            address: addressData.address || addressData.formattedAddress || '',
            latitude: addressData.latitude || null,
            longitude: addressData.longitude || null,
            google_place_id: addressData.placeId || '',
            formatted_address: addressData.formattedAddress || '',
            address_components: addressData.components || null,
        }));
        setErrors((prev) => ({ ...prev, address: undefined }));
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = {};
        if (!formData.name.trim()) next.name = t('customers.nameRequired');
        if (!formData.phoneNumber.trim()) next.phoneNumber = t('customers.phoneRequired');
        if (!formData.address.trim()) next.address = t('customers.addressRequired');
        setErrors(next);
        if (Object.keys(next).length) return;

        const { countryCode, phoneNumber, ...rest } = formData;
        setSaving(true);
        try {
            await onSave({ ...rest, name: rest.name.trim(), phone: formatPhone(countryCode, phoneNumber) });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={customer ? t('customers.editCustomer') : t('customers.addNewCustomer')}
            onClose={onClose}
            onSubmit={handleSubmit}
            closeLabel={t('common.close')}
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('customers.cancel')}</Button>
                    <Button type="submit" loading={saving}>
                        {customer ? t('customers.save') : t('customers.addNewCustomer')}
                    </Button>
                </>
            )}
        >
            <div className="space-y-4">
                <Field label={t('customers.name')} required error={errors.name}>
                    <Input name="name" value={formData.name} onChange={handleChange} autoComplete="name" />
                </Field>

                <Field label={t('customers.phone')} required error={errors.phoneNumber}>
                    <PhoneInput
                        countryCode={formData.countryCode}
                        number={formData.phoneNumber}
                        onCountryChange={(v) => set('countryCode', v)}
                        onNumberChange={(v) => set('phoneNumber', v)}
                        countryLabel={t('common.countryCode')}
                        placeholder={t('customers.phonePlaceholder')}
                    />
                </Field>

                <Field label={t('customers.email')}>
                    <Input type="email" name="email" value={formData.email} onChange={handleChange} autoComplete="email" />
                </Field>

                <Field label={t('customers.address')} required error={errors.address}>
                    {googleMapsKey ? (
                        <GooglePlacesAutocomplete
                            onChange={handleAddressSelect}
                            placeholder={formData.address || t('customers.addressPlaceholder')}
                            apiKey={googleMapsKey}
                        />
                    ) : (
                        <Input name="address" value={formData.address} onChange={handleChange}
                            placeholder={t('customers.addressPlaceholder')} />
                    )}
                </Field>

                <Field label={t('customers.notes')}>
                    <Textarea name="notes" value={formData.notes} onChange={handleChange} />
                </Field>
            </div>
        </Modal>
    );
};

export default CustomerModal;
