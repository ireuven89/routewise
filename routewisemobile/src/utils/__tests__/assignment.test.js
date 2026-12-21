import { isOpenOffer } from '../assignment';

describe('isOpenOffer', () => {
  it.each([
    ['pending scheduled job', { assignment_status: 'pending', status: 'scheduled' }, true],
    ['pending in-progress job', { assignment_status: 'pending', status: 'in_progress' }, true],
    ['pending but cancelled', { assignment_status: 'pending', status: 'cancelled' }, false],
    ['pending but completed', { assignment_status: 'pending', status: 'completed' }, false],
    ['accepted job', { assignment_status: 'accepted', status: 'scheduled' }, false],
    ['no assignment status', { assignment_status: null, status: 'scheduled' }, false],
    ['no job', undefined, false],
  ])('%s -> %s', (_name, job, expected) => {
    expect(isOpenOffer(job)).toBe(expected);
  });
});
