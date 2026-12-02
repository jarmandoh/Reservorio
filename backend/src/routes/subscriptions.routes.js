'use strict';

const express = require('express');
const { body, param } = require('express-validator');
const { requireAdmin, requireAuth, requireBusinessAuth, requireOwnerAuth } = require('../middleware/auth');
const { handleValidation } = require('../middleware/validation');
const subscriptions = require('../services/subscriptions.service');

const router = express.Router();

router.get('/plans', async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listPlans() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/transfer-info', requireAuth, async (req, res) => {
  if (!['admin', 'owner', 'business-admin'].includes(req.authPayload.role)) {
    return res
      .status(403)
      .json({ ok: false, message: 'Solo propietarios pueden consultar los datos de transferencia.' });
  }
  return res.json({ ok: true, data: subscriptions.getTransferInformation() });
});

router.get('/admin/plans', requireAdmin, async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listPlans() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.put(
  '/admin/plans/:planId',
  requireAdmin,
  [
    param('planId').isIn(['monthly', 'semester', 'annual']),
    body('baseMonthlyPrice').optional({ nullable: true }).isFloat({ min: 0, max: 1000000000 }),
    body('enabled').isBoolean().toBoolean(),
    body('benefits').isArray({ max: 8 }),
    body('benefits.*').isString().isLength({ max: 200 }),
    handleValidation,
  ],
  async (req, res) => {
    try {
      const result = await subscriptions.updatePlan(req.params.planId, req.body);
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

router.get('/admin/free-registration', requireAdmin, async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.getFreeRegistrationSettings() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.put(
  '/admin/free-registration',
  requireAdmin,
  [
    body('enabled').isBoolean().toBoolean(),
    body('startsAt').isISO8601({ strict: true }),
    body('endsAt').isISO8601({ strict: true }),
    handleValidation,
  ],
  async (req, res) => {
    try {
      const result = await subscriptions.updateFreeRegistrationSettings(req.body);
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

router.get('/admin/owners', requireAdmin, async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listOwners() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/admin/subscriptions', requireAdmin, async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listAdminSubscriptions() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.get('/admin/payments', requireAdmin, async (_req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listAdminSubscriptionPayments() });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.patch(
  '/admin/payments/:paymentId',
  requireAdmin,
  [
    param('paymentId').isUUID(),
    body('status').isIn(['approved', 'rejected']),
    body('adminNote').optional().isString().isLength({ max: 500 }),
    handleValidation,
  ],
  async (req, res) => {
    try {
      const result = await subscriptions.reviewSubscriptionPayment(
        req.params.paymentId,
        req.body.status,
        req.body.adminNote
      );
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

router.post(
  '/admin/notifications',
  requireAdmin,
  [
    body('ownerId').optional({ nullable: true }).isString().isLength({ max: 128 }),
    body('title').isString().isLength({ min: 1, max: 120 }),
    body('message').isString().isLength({ min: 1, max: 2000 }),
    handleValidation,
  ],
  async (req, res) => {
    try {
      const result = await subscriptions.sendOwnerNotification(req.body);
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

router.get('/notifications', requireOwnerAuth, async (req, res) => {
  try {
    return res.json({ ok: true, data: await subscriptions.listOwnerNotifications(req.authPayload.ownerId) });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.patch(
  '/notifications/:notificationId/read',
  requireOwnerAuth,
  [param('notificationId').isUUID(), handleValidation],
  async (req, res) => {
    try {
      const result = await subscriptions.markOwnerNotificationRead(req.authPayload.ownerId, req.params.notificationId);
      if (!result) return res.status(404).json({ ok: false, message: 'Notificación no encontrada.' });
      return res.json({ ok: true, data: result });
    } catch (error) {
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

router.get('/:businessId', requireBusinessAuth, async (req, res) => {
  try {
    const subscription = await subscriptions.getOwnerSubscription(req.params.businessId);
    return res.json({ ok: true, data: subscription });
  } catch (error) {
    return res.status(500).json({ ok: false, message: error.message });
  }
});

router.post(
  '/:businessId/payments',
  requireBusinessAuth,
  [
    param('businessId').trim().notEmpty(),
    body('planId').isIn(['monthly', 'semester', 'annual']),
    body('transferReference').isString().isLength({ min: 3, max: 120 }),
    body('idempotencyKey').isString().isLength({ min: 8, max: 128 }),
    handleValidation,
  ],
  async (req, res) => {
    if (req.authPayload.role !== 'owner') {
      return res
        .status(403)
        .json({ ok: false, message: 'Solo el propietario puede solicitar un pago de suscripción.' });
    }
    try {
      const result = await subscriptions.requestMonthlyPayment({
        businessId: req.params.businessId,
        ...req.body,
      });
      return res.status(result.status).json({
        ok: result.ok,
        ...(result.ok ? { data: result.data } : { message: result.message }),
      });
    } catch (error) {
      if (error.code === '23505') {
        return res
          .status(409)
          .json({ ok: false, message: 'La referencia de transferencia ya está asociada a otro pago.' });
      }
      return res.status(500).json({ ok: false, message: error.message });
    }
  }
);

module.exports = router;
