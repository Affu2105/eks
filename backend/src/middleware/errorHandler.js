export class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const notFoundHandler = (req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
};

export const errorHandler = (error, req, res, next) => {
  if (error.code === '28P01' || error.message === 'The server does not support SSL connections') {
    console.error(error.code === '28P01'
      ? 'PostgreSQL rejected the database login (28P01). Check DB_HOST, DB_USER and DB_PASSWORD in the API environment.'
      : 'PostgreSQL refused SSL. Check DB_HOST and DB_SSL. Keep SSL enabled for RDS.');
    return res.status(503).json({ success: false, message: 'Database unavailable. Please try again later.' });
  }

  const statusCode = error.statusCode || (error.code === '23505' ? 409 : 500);
  if (statusCode >= 500) {
    console.error(error.message);
    return res.status(statusCode).json({ success: false, message: 'Internal server error' });
  }
  const message = error.code === '23505' ? 'Employee ID or email already exists' : error.message || 'Internal server error';
  res.status(statusCode).json({ success: false, message });
};
