'use strict';

const express = require('express');
const { body, param } = require('express-validator');
const { requireAdmin } = require('../middleware/auth');
const { handleValidation } = require('../middleware/validation');
const { audit } = require('../middleware/audit');
const logger = require('../logger');
const {
  getMarketplaceStats,
  listAllReviews,
  deleteReview,
  listAllServices,
  deleteService,
  listAdminPayments,
} = require('../services/admin.service');
const { listAdminUsers, updateAdminUser, setAdminUserActive } = require('../services/admin-users.service');

const router = express.Router();

router.use(requireAdmin);

router.get('/users', async (_req, res) => {
  try {
    const result = await listAdminUsers();
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    logger.error('[admin-users] list route failed:', error.message);
    return res.status(500).json({ ok: false, message: 'No se pudieron cargar los usuarios.' });
  }
});

router.put(
  '/users/:role/:id',
  param('role').isIn(['owner', 'customer']).withMessage('tipo de usuario inválido'),
  param('id').trim().notEmpty().withMessage('identificador requerido'),
  body('name').isString().trim().notEmpty().isLength({ max: 160 }).withMessage('nombre inválido'),
  body('email').trim().toLowerCase().isEmail().withMessage('email inválido'),
  body('phone').isString().trim().isLength({ max: 40 }).withMessage('teléfono inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await updateAdminUser(req.params.role, req.params.id, req.body);
      if (result.ok) {
        audit('admin.user.updated', {
          actor: req.authPayload.email,
          role: result.data.role,
          userId: result.data.id,
          email: result.data.email,
        });
      }
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      logger.error('[admin-users] update route failed:', error.message);
      return res.status(500).json({ ok: false, message: 'No se pudo guardar el usuario.' });
    }
  }
);

router.patch(
  '/users/:role/:id/status',
  param('role').isIn(['owner', 'customer']).withMessage('tipo de usuario inválido'),
  param('id').trim().notEmpty().withMessage('identificador requerido'),
  body('isActive').isBoolean().toBoolean().withMessage('estado inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await setAdminUserActive(req.params.role, req.params.id, req.body.isActive);
      if (result.ok) {
        audit(result.data.isActive ? 'admin.user.activated' : 'admin.user.blocked', {
          actor: req.authPayload.email,
          role: result.data.role,
          userId: result.data.id,
        });
      }
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      logger.error('[admin-users] status route failed:', error.message);
      return res.status(500).json({ ok: false, message: 'No se pudo cambiar el estado del usuario.' });
    }
  }
);

router.get('/stats', async (req, res) => {
  try {
    const result = await getMarketplaceStats();
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/payments', async (req, res) => {
  try {
    const result = await listAdminPayments(req.query);
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/reviews', async (req, res) => {
  try {
    const result = await listAllReviews();
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.delete('/reviews/:id', async (req, res) => {
  try {
    const result = await deleteReview(req.params.id);
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/services', async (req, res) => {
  try {
    const result = await listAllServices();
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.delete('/services/:serviceId', async (req, res) => {
  try {
    const result = await deleteService(req.params.serviceId);
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

module.exports = router;
