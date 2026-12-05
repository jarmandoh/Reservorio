'use strict';

const { timingSafeEqual } = require('crypto');

function createMetricsAuth({ production, token }) {
  const expectedToken = Buffer.from(String(token || '').trim());

  return function metricsAuth(req, res, next) {
    if (!production) return next();
    if (!expectedToken.length) return res.sendStatus(404);

    const match = /^Bearer (\S+)$/i.exec(String(req.get('authorization') || ''));
    if (!match) return res.sendStatus(401);

    const providedToken = Buffer.from(match[1]);
    if (providedToken.length !== expectedToken.length || !timingSafeEqual(providedToken, expectedToken)) {
      return res.sendStatus(401);
    }

    return next();
  };
}

module.exports = { createMetricsAuth };
