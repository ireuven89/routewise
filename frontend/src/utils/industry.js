// Industry-specific nouns ("Technicians" vs "Workers", "Jobs" vs "Projects").
// Only construction has its own wording today; every other trade (hvac, plumbing,
// electrical, ...) uses the technician/job wording.
const KNOWN = ['hvac', 'construction'];

export const industryKey = (industry) => (KNOWN.includes(industry) ? industry : 'hvac');

export const industryLabels = (t, industry) => {
    const key = industryKey(industry);
    const l = (name) => t(`industry.${key}.${name}`);
    return {
        key,
        workers: l('workers'),
        workerSingle: l('workerSingle'),
        jobs: l('jobs'),
        jobSingle: l('jobSingle'),
        newJob: l('newJob'),
        addWorker: l('addWorker'),
        editWorker: l('editWorker'),
        registerWorker: l('registerWorker'),
    };
};
