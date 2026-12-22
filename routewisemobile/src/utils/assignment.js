// A job is an open offer only while it is pending and still workable. A cancelled or
// completed job can keep assignment_status 'pending', but the API refuses to accept it.
export const isOpenOffer = (job) =>
  job?.assignment_status === 'pending' && job.status !== 'cancelled' && job.status !== 'completed';
