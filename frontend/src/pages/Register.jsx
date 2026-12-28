import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FaHardHat } from 'react-icons/fa';
import { FiDroplet, FiWind, FiZap } from 'react-icons/fi';
import { authAPI } from '../api/client';
import { DEFAULT_COUNTRY_CODE, formatPhone } from '../utils/phone';
import { useLanguage } from '../context/LanguageContext';
import AuthLayout from '../components/AuthLayout';
import { Alert, Button, Field, Input, PasswordInput, PhoneInput, buttonClass } from '../components/ui';
import cx from '../components/ui/cx';
import { authErrorKey, isEmail, startSession } from '../utils/auth';

const INDUSTRIES = [
    { value: 'plumbing', icon: FiDroplet },
    { value: 'hvac', icon: FiWind },
    { value: 'electrical', icon: FiZap },
    { value: 'construction', icon: FaHardHat },
];

const Register = () => {
    const { t } = useLanguage();
    const [formData, setFormData] = useState({
        name: '',
        countryCode: DEFAULT_COUNTRY_CODE,
        phoneNumber: '',
        companyName: '',
        email: '',
        password: '',
        confirmPassword: '',
        industry: '',
    });
    const [errors, setErrors] = useState({}); // field -> translation key
    const [failure, setFailure] = useState('');
    const [loading, setLoading] = useState(false);

    const set = (name, value) => {
        setFormData((prev) => ({ ...prev, [name]: value }));
        setErrors((prev) => ({ ...prev, [name]: undefined }));
    };
    const handleChange = (e) => set(e.target.name, e.target.value);
    const errorOf = (name) => (errors[name] ? t(errors[name]) : undefined);

    const validate = () => {
        const next = {};
        if (!formData.industry) next.industry = 'auth.selectIndustry';
        if (!formData.companyName.trim()) next.companyName = 'auth.errors.companyRequired';
        if (!formData.name.trim()) next.name = 'auth.errors.nameRequired';
        if (!formData.phoneNumber.trim()) next.phoneNumber = 'auth.errors.phoneRequired';
        if (!formData.email.trim()) next.email = 'auth.errors.emailRequired';
        else if (!isEmail(formData.email)) next.email = 'auth.errors.emailInvalid';
        if (!formData.password) next.password = 'auth.errors.passwordRequired';
        else if (formData.password.length < 6) next.password = 'auth.passwordTooShort';
        if (!formData.confirmPassword) next.confirmPassword = 'auth.errors.confirmRequired';
        else if (formData.password !== formData.confirmPassword) next.confirmPassword = 'auth.passwordsNoMatch';
        return next;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = validate();
        setErrors(next);
        setFailure('');
        const firstInvalid = Object.keys(next)[0];
        if (firstInvalid) {
            // Bring the first problem into view: on a phone the button is far below it.
            e.currentTarget.querySelector(`[name="${firstInvalid}"]`)?.focus();
            return;
        }

        setLoading(true);
        try {
            const response = await authAPI.register({
                name: formData.name.trim(),
                phone: formatPhone(formData.countryCode, formData.phoneNumber),
                company_name: formData.companyName.trim(),
                email: formData.email.trim(),
                password: formData.password,
                industry: formData.industry,
            });
            startSession(response.data);
        } catch (err) {
            setFailure(authErrorKey(err));
            setLoading(false);
        }
    };

    const passwordLabels = { showLabel: t('common.showPassword'), hideLabel: t('common.hidePassword') };

    return (
        <AuthLayout title={t('auth.createAccount')} subtitle={t('auth.getStarted')}>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <fieldset aria-describedby={errors.industry ? 'industry-error' : undefined}>
                    <legend className="block text-sm font-medium text-gray-700 mb-1.5">{t('auth.industryQuestion')}</legend>
                    <div className="grid grid-cols-2 gap-2">
                        {INDUSTRIES.map(({ value, icon: Icon }) => {
                            const selected = formData.industry === value;
                            return (
                                <button key={value} type="button" name="industry" aria-pressed={selected}
                                    onClick={() => set('industry', value)}
                                    className={cx('flex items-center gap-2.5 h-12 px-3 rounded-xl border text-sm font-semibold transition-colors',
                                        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1',
                                        selected ? 'bg-brand border-brand text-white'
                                            : errors.industry ? 'border-danger text-gray-800'
                                                : 'border-gray-300 text-gray-800 hover:bg-gray-50')}>
                                    <Icon className="w-5 h-5 flex-shrink-0" aria-hidden="true" />
                                    {t(`serviceTypes.${value}`)}
                                </button>
                            );
                        })}
                    </div>
                    {errors.industry && (
                        <p id="industry-error" role="alert" className="mt-1.5 text-sm font-medium text-danger-700">{errorOf('industry')}</p>
                    )}
                </fieldset>

                <Field label={t('auth.companyName')} error={errorOf('companyName')}>
                    <Input name="companyName" autoComplete="organization" value={formData.companyName} onChange={handleChange} />
                </Field>
                <Field label={t('auth.yourName')} error={errorOf('name')}>
                    <Input name="name" autoComplete="name" value={formData.name} onChange={handleChange} />
                </Field>
                <Field label={t('auth.phoneNumber')} error={errorOf('phoneNumber')}>
                    <PhoneInput
                        countryCode={formData.countryCode}
                        number={formData.phoneNumber}
                        onCountryChange={(v) => set('countryCode', v)}
                        onNumberChange={(v) => set('phoneNumber', v)}
                        countryLabel={t('common.countryCode')}
                        placeholder={t('auth.phonePlaceholder')}
                    />
                </Field>
                <Field label={t('auth.email')} error={errorOf('email')}>
                    <Input type="email" name="email" dir="ltr" autoComplete="username" value={formData.email}
                        onChange={handleChange} placeholder={t('auth.emailPlaceholder')} />
                </Field>
                <Field label={t('auth.password')} hint={t('auth.passwordHint')} error={errorOf('password')}>
                    <PasswordInput name="password" autoComplete="new-password" value={formData.password}
                        onChange={handleChange} {...passwordLabels} />
                </Field>
                <Field label={t('auth.confirmPassword')} error={errorOf('confirmPassword')}>
                    <PasswordInput name="confirmPassword" autoComplete="new-password" value={formData.confirmPassword}
                        onChange={handleChange} {...passwordLabels} />
                </Field>

                {/* Next to the button, where the eye is after submitting a long form. */}
                {failure && <Alert>{t(failure)}</Alert>}
                <Button type="submit" variant="accent" loading={loading} className="w-full">
                    {loading ? t('auth.creatingAccount') : t('auth.createAccountBtn')}
                </Button>
            </form>

            <div className="mt-6 pt-6 border-t border-gray-200 text-center">
                <p className="text-sm text-gray-600 mb-3">{t('auth.alreadyHaveAccount')}</p>
                <Link to="/login" className={buttonClass('secondary', 'md', 'w-full')}>{t('auth.signIn')}</Link>
            </div>
        </AuthLayout>
    );
};

export default Register;
