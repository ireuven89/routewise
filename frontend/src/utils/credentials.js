// Licences, diplomas, certificates and insurance: the option lists and helpers shared by the
// Technicians page, Settings and the staff review list.
import { formatDate } from './format';

export const MAX_FILE_MB = 10;
export const ACCEPTED_FILES = 'application/pdf,image/jpeg,image/png,image/webp';

export const WORKER_KINDS = ['license', 'diploma', 'certificate'];
export const TRADES = ['electrical', 'plumbing', 'hvac', 'gas'];
export const ELECTRICIAN_GRADES = [
    'assistant', 'practical', 'qualified', 'chief', 'technician', 'practical_engineer', 'engineer',
];

const STATE_TONES = {
    pending: 'info', valid: 'success', expiring: 'warning', expired: 'danger', rejected: 'danger',
};
export const stateTone = (state) => STATE_TONES[state] || 'gray';

const ERROR_CODES = [
    'worker', 'grade', 'number', 'expires_on', 'expired', 'file', 'file_size', 'file_type',
    'storage', 'already_reviewed', 'reason', 'not_found',
];
export const credentialError = (err, t) => {
    const code = err?.response?.data?.code;
    return t(`credentials.errors.${ERROR_CODES.includes(code) ? code : 'generic'}`);
};

// "2027-03-09" is a calendar date: read it in local time so it never shifts by a day.
export const formatExpiry = (date) => (date ? formatDate(`${date}T00:00:00`) : '');

// Opens a document in a new tab. The tab is opened before the request, because browsers block
// a tab that isn't opened directly by the click.
export const openDocument = async (getFile, id) => {
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
        const res = await getFile(id);
        if (tab) tab.location.replace(res.data.url);
        else window.location.assign(res.data.url);
    } catch (err) {
        tab?.close();
        throw err;
    }
};
