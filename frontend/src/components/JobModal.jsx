import { useState } from 'react';
import { format } from 'date-fns';
import { useLanguage } from '../context/LanguageContext';
import useSubmitKey from '../hooks/useSubmitKey';
import { Button, Field, Input, Modal, Select, Textarea } from './ui';

const JobModal = ({ job, customers, technicians, onSave, onClose }) => {
    const { t } = useLanguage();
    const submitKey = useSubmitKey();

    const [formData, setFormData] = useState({
        customer_id: job?.customer_id || '',
        technician_id: job?.worker_id || '', // the API calls the assignee worker_id
        title: job?.title || '',
        description: job?.description || '',
        // datetime-local wants local time; slicing the UTC ISO string would shift it by the TZ offset.
        scheduled_at: job?.scheduled_at ? format(new Date(job.scheduled_at), "yyyy-MM-dd'T'HH:mm") : '',
        duration_minutes: job?.duration_minutes || 60,
        price: job?.price ?? '',
    });
    const [errors, setErrors] = useState({});
    const [saving, setSaving] = useState(false);

    // An inactive technician isn't in the list but can still hold the job being edited.
    const technicianOptions = job?.worker_id && !technicians.some((tech) => tech.id === job.worker_id)
        ? [...technicians, { id: job.worker_id, name: job.worker?.name || `#${job.worker_id}` }]
        : technicians;

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => ({ ...prev, [name]: value }));
        if (errors[name]) setErrors((prev) => ({ ...prev, [name]: undefined }));
    };

    const validate = () => {
        const next = {};
        if (!formData.customer_id) next.customer_id = t('jobs.customerRequired');
        if (!String(formData.title).trim()) next.title = t('jobs.titleRequired');
        if (!formData.scheduled_at) next.scheduled_at = t('jobs.scheduledRequired');
        setErrors(next);
        return Object.keys(next).length === 0;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!validate()) return;
        const jobData = {
            ...formData,
            title: formData.title.trim(),
            customer_id: parseInt(formData.customer_id, 10),
            technician_id: formData.technician_id ? parseInt(formData.technician_id, 10) : null,
            duration_minutes: parseInt(formData.duration_minutes, 10) || 60,
            price: formData.price !== '' && formData.price != null ? parseFloat(formData.price) : null,
            scheduled_at: new Date(formData.scheduled_at).toISOString(),
        };
        setSaving(true);
        try {
            await onSave(job ? jobData : { ...jobData, idempotency_key: submitKey(jobData) });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal
            title={job ? t('jobs.editJob') : t('jobs.createNewJob')}
            onClose={onClose}
            onSubmit={handleSubmit}
            closeLabel={t('common.close')}
            size="lg"
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('jobs.cancel')}</Button>
                    <Button type="submit" loading={saving}>
                        {job ? t('jobs.updateJob') : t('jobs.createJobBtn')}
                    </Button>
                </>
            )}
        >
            <div className="space-y-4">
                {/* The API can't move an existing job to another customer, so it is locked when editing. */}
                <Field label={t('jobs.customerLabel')} required error={errors.customer_id}
                    hint={job ? t('jobs.customerLocked') : customers.length === 0 ? t('jobs.noCustomersYet') : undefined}>
                    <Select name="customer_id" disabled={!!job} value={formData.customer_id} onChange={handleChange}>
                        <option value="">{t('jobs.selectCustomer')}</option>
                        {customers.map((customer) => (
                            <option key={customer.id} value={customer.id}>
                                {customer.name}{customer.address ? ` – ${customer.address}` : ''}
                            </option>
                        ))}
                    </Select>
                </Field>

                <Field label={t('jobs.jobTitle')} required error={errors.title}>
                    <Input name="title" value={formData.title} onChange={handleChange}
                        placeholder={t('jobs.jobTitlePlaceholder')} />
                </Field>

                <Field label={t('jobs.description')}>
                    <Textarea name="description" value={formData.description} onChange={handleChange}
                        placeholder={t('jobs.descriptionPlaceholder')} />
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label={t('jobs.scheduledDateTime')} required error={errors.scheduled_at}>
                        <Input type="datetime-local" name="scheduled_at" value={formData.scheduled_at} onChange={handleChange} />
                    </Field>
                    <Field label={t('jobs.technicianLabel')}>
                        <Select name="technician_id" value={formData.technician_id} onChange={handleChange}>
                            <option value="">{t('jobs.unassigned')}</option>
                            {technicianOptions.map((tech) => (
                                <option key={tech.id} value={tech.id}>{tech.name}</option>
                            ))}
                        </Select>
                    </Field>
                    <Field label={t('jobs.duration')}>
                        <Input type="number" name="duration_minutes" value={formData.duration_minutes}
                            onChange={handleChange} min="15" step="15" inputMode="numeric" />
                    </Field>
                    <Field label={t('jobs.price')}>
                        <Input type="number" name="price" value={formData.price} onChange={handleChange}
                            min="0" step="0.01" inputMode="decimal" placeholder="350" />
                    </Field>
                </div>
            </div>
        </Modal>
    );
};

export default JobModal;
