import { useState } from 'react';
import { Link } from 'react-router-dom';
import { authAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import AuthLayout from '../components/AuthLayout';
import { Alert, Button, Field, Input, PasswordInput, buttonClass } from '../components/ui';
import { authErrorKey, isEmail, startSession } from '../utils/auth';

const Login = () => {
    const { t } = useLanguage();
    const [formData, setFormData] = useState({ email: '', password: '' });
    const [errors, setErrors] = useState({});
    const [failure, setFailure] = useState(''); // translation key
    const [loading, setLoading] = useState(false);

    const handleChange = ({ target: { name, value } }) => {
        setFormData((prev) => ({ ...prev, [name]: value }));
        setErrors((prev) => ({ ...prev, [name]: undefined }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = {};
        if (!formData.email.trim()) next.email = 'auth.errors.emailRequired';
        else if (!isEmail(formData.email)) next.email = 'auth.errors.emailInvalid';
        if (!formData.password) next.password = 'auth.errors.passwordRequired';
        setErrors(next);
        setFailure('');
        if (Object.keys(next).length) return;

        setLoading(true);
        try {
            const response = await authAPI.login({ email: formData.email.trim(), password: formData.password });
            startSession(response.data);
        } catch (err) {
            setFailure(authErrorKey(err));
            setLoading(false);
        }
    };

    return (
        <AuthLayout title={t('auth.welcomeBack')} subtitle={t('auth.signInTo')}>
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {failure && <Alert>{t(failure)}</Alert>}
                <Field label={t('auth.email')} error={errors.email && t(errors.email)}>
                    <Input type="email" name="email" dir="ltr" autoComplete="username" value={formData.email}
                        onChange={handleChange} placeholder={t('auth.emailPlaceholder')} />
                </Field>
                <Field label={t('auth.password')} error={errors.password && t(errors.password)}>
                    <PasswordInput name="password" autoComplete="current-password" value={formData.password}
                        onChange={handleChange} showLabel={t('common.showPassword')} hideLabel={t('common.hidePassword')} />
                </Field>
                <Button type="submit" variant="accent" loading={loading} className="w-full">
                    {loading ? t('auth.signingIn') : t('auth.signIn')}
                </Button>
            </form>

            <div className="mt-6 pt-6 border-t border-gray-200 text-center">
                <p className="text-sm text-gray-600 mb-3">{t('auth.dontHaveAccount')}</p>
                <Link to="/register" className={buttonClass('secondary', 'md', 'w-full')}>{t('auth.createAccountBtn')}</Link>
            </div>
        </AuthLayout>
    );
};

export default Login;
