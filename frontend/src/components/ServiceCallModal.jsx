import { useCallback, useState } from 'react';
import { addHours, format, startOfHour } from 'date-fns';
import { serviceCallsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import useSubmitKey from '../hooks/useSubmitKey';
import useGoogleMapsKey from '../hooks/useGoogleMapsKey';
import { DEFAULT_COUNTRY_CODE, formatPhone } from '../utils/phone';
import GooglePlacesAutocomplete from './GooglePlacesAutocomplete';
import { Alert, Button, Field, Input, Modal, PhoneInput, Select, Textarea } from './ui';

// One form for a phone call: finds or creates the customer and schedules the job.
const ServiceCallModal = ({ workers, onSuccess, onClose }) => {
    const { t } = useLanguage();
    const submitKey = useSubmitKey();
    const googleMapsKey = useGoogleMapsKey();

    const [formData, setFormData] = useState(() => ({
        customerName: '',
        countryCode: DEFAULT_COUNTRY_CODE,
        phoneNumber: '',
        email: '',
        address: '',
        latitude: null,
        longitude: null,
        google_place_id: '',
        formatted_address: '',
        address_components: null,
        title: '',
        description: '',
        scheduledDate: format(addHours(startOfHour(new Date()), 1), "yyyy-MM-dd'T'HH:mm"),
        priority: 'medium',
        technicianId: '',
    }));
    const [errors, setErrors] = useState({});
    const [submitting, setSubmitting] = useState(false);
    const [failed, setFailed] = useState(false);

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
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = {};
        if (!formData.customerName.trim()) next.customerName = t('customers.nameRequired');
        if (!formData.phoneNumber.trim()) next.phoneNumber = t('customers.phoneRequired');
        if (!formData.title.trim()) next.title = t('jobs.titleRequired');
        if (!formData.scheduledDate) next.scheduledDate = t('jobs.scheduledRequired');
        setErrors(next);
        if (Object.keys(next).length) return;

        setSubmitting(true);
        setFailed(false);
        try {
            const payload = {
                customer: {
                    name: formData.customerName.trim(),
                    // Same +972… format customers are saved in, so an existing customer is found by phone.
                    phone: formatPhone(formData.countryCode, formData.phoneNumber),
                    email: formData.email,
                    address: formData.address,
                    latitude: formData.latitude,
                    longitude: formData.longitude,
                    google_place_id: formData.google_place_id,
                    formatted_address: formData.formatted_address,
                    address_components: formData.address_components,
                },
                job: {
                    title: formData.title.trim(),
                    description: formData.description,
                    scheduled_date: new Date(formData.scheduledDate).toISOString(),
                    priority: formData.priority,
                    status: 'scheduled',
                },
                technician_id: formData.technicianId ? Number(formData.technicianId) : null,
            };
            const res = await serviceCallsAPI.create({ ...payload, idempotency_key: submitKey(payload) });
            onSuccess(res.data);
        } catch (err) {
            console.error('Failed to create service call:', err);
            setFailed(true);
            setSubmitting(false);
        }
    };

    const activeWorkers = (workers || []).filter((w) => w.is_active);
    const sectionTitle = 'text-sm font-semibold text-gray-900 mb-3';

    return (
        <Modal
            title={t('serviceCall.title')}
            subtitle={t('dashboard.newServiceCallSub')}
            onClose={onClose}
            onSubmit={handleSubmit}
            closeLabel={t('common.close')}
            size="lg"
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('serviceCall.cancel')}</Button>
                    <Button type="submit" loading={submitting}>
                        {submitting ? t('serviceCall.submitting') : t('serviceCall.submit')}
                    </Button>
                </>
            )}
        >
            <div className="space-y-6">
                {failed && <Alert>{t('serviceCall.error')}</Alert>}

                <section>
                    <h3 className={sectionTitle}>{t('serviceCall.customerInfo')}</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field label={t('serviceCall.customerName')} required error={errors.customerName}>
                            <Input name="customerName" value={formData.customerName} onChange={handleChange} autoComplete="off" />
                        </Field>
                        <Field label={t('serviceCall.phone')} required error={errors.phoneNumber}>
                            <PhoneInput
                                countryCode={formData.countryCode}
                                number={formData.phoneNumber}
                                onCountryChange={(v) => set('countryCode', v)}
                                onNumberChange={(v) => set('phoneNumber', v)}
                                countryLabel={t('common.countryCode')}
                                placeholder={t('serviceCall.phonePlaceholder')}
                            />
                        </Field>
                        <Field label={t('serviceCall.address')}>
                            {googleMapsKey ? (
                                <GooglePlacesAutocomplete onChange={handleAddressSelect}
                                    placeholder={t('serviceCall.addressPlaceholder')} apiKey={googleMapsKey} />
                            ) : (
                                <Input name="address" value={formData.address} onChange={handleChange}
                                    placeholder={t('serviceCall.addressPlaceholder')} />
                            )}
                        </Field>
                        <Field label={t('serviceCall.email')}>
                            <Input type="email" name="email" value={formData.email} onChange={handleChange} autoComplete="off" />
                        </Field>
                    </div>
                </section>

                <section>
                    <h3 className={sectionTitle}>{t('serviceCall.jobDetails')}</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field label={t('serviceCall.jobTitle')} required error={errors.title} className="sm:col-span-2">
                            <Input name="title" value={formData.title} onChange={handleChange}
                                placeholder={t('serviceCall.jobTitlePlaceholder')} />
                        </Field>
                        <Field label={t('serviceCall.description')} className="sm:col-span-2">
                            <Textarea name="description" value={formData.description} onChange={handleChange}
                                placeholder={t('serviceCall.descriptionPlaceholder')} />
                        </Field>
                        <Field label={t('serviceCall.scheduledDate')} required error={errors.scheduledDate}>
                            <Input type="datetime-local" name="scheduledDate" value={formData.scheduledDate} onChange={handleChange} />
                        </Field>
                        <Field label={t('serviceCall.technician')}>
                            <Select name="technicianId" value={formData.technicianId} onChange={handleChange}>
                                <option value="">{t('serviceCall.selectTechnician')}</option>
                                {activeWorkers.map((w) => (
                                    <option key={w.id} value={w.id}>{w.name}</option>
                                ))}
                            </Select>
                        </Field>
                        <Field label={t('serviceCall.priority')}>
                            <Select name="priority" value={formData.priority} onChange={handleChange}>
                                <option value="low">{t('serviceCall.priorityLow')}</option>
                                <option value="medium">{t('serviceCall.priorityMedium')}</option>
                                <option value="high">{t('serviceCall.priorityHigh')}</option>
                            </Select>
                        </Field>
                    </div>
                </section>
            </div>
        </Modal>
    );
};

export default ServiceCallModal;
