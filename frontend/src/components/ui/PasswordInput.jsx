import { useState } from 'react';
import { FiEye, FiEyeOff } from 'react-icons/fi';
import { Input } from './Field';

// A password field with a show/hide button. Goes inside <Field>.
const PasswordInput = ({ showLabel, hideLabel, ...rest }) => {
    const [visible, setVisible] = useState(false);
    const Icon = visible ? FiEyeOff : FiEye;
    return (
        <div className="relative">
            <Input type={visible ? 'text' : 'password'} className="pe-12" {...rest} />
            <button type="button" onClick={() => setVisible((v) => !v)} aria-label={visible ? hideLabel : showLabel}
                className="absolute inset-y-0 end-0 w-11 flex items-center justify-center rounded-xl text-gray-500 hover:text-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                <Icon className="w-5 h-5" aria-hidden="true" />
            </button>
        </div>
    );
};

export default PasswordInput;
