const Joi = require('joi');

const calendarDate = Joi.string().custom((value, helpers) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const utcDate = new Date(`${value}T00:00:00Z`);
    if (Number.isFinite(utcDate.getTime()) && utcDate.toISOString().slice(0, 10) === value) {
      return value;
    }
  }
  return helpers.error('any.invalid');
}).messages({ 'any.invalid': '{{#label}} must be a valid calendar date (YYYY-MM-DD)' });

const clientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow('')
});

const workEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().required(),
  hours: Joi.number().positive().max(24).precision(2).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: calendarDate.required()
});

const updateWorkEntrySchema = Joi.object({
  clientId: Joi.number().integer().positive().optional(),
  hours: Joi.number().positive().max(24).precision(2).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  date: calendarDate.optional()
}).min(1); // At least one field must be provided

const duplicateWorkEntrySchema = Joi.object({
  date: calendarDate.optional()
});

const updateClientSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  department: Joi.string().trim().max(255).optional().allow(''),
  email: Joi.string().trim().email().max(255).optional().allow('')
}).min(1); // At least one field must be provided

const PROJECT_STATUSES = ['active', 'completed', 'on-hold'];
const projectStatusSchema = Joi.string().valid(...PROJECT_STATUSES);

const projectSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).required(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  clientId: Joi.number().integer().positive().required(),
  startDate: calendarDate.required(),
  status: projectStatusSchema.default('active')
});

const updateProjectSchema = Joi.object({
  name: Joi.string().trim().min(1).max(255).optional(),
  description: Joi.string().trim().max(1000).optional().allow(''),
  clientId: Joi.number().integer().positive().optional(),
  startDate: calendarDate.optional(),
  status: projectStatusSchema.optional()
}).min(1); // At least one field must be provided

const emailSchema = Joi.object({
  email: Joi.string().email().required()
});

const predictDurationSchema = Joi.object({
  clientId: Joi.number().integer().positive().required(),
  category: Joi.string().trim().max(100).optional().allow(''),
  description: Joi.string().trim().max(1000).optional().allow(''),
  summary: Joi.string().trim().max(500).optional().allow(''),
  date: calendarDate.optional()
});

const CATEGORY_TAXONOMY = ['Development', 'Meeting', 'Admin', 'Support', 'Research', 'Other'];

const categorizeRequestSchema = Joi.object({
  description: Joi.string().trim().max(1000).allow(''),
  entry_id: Joi.number().integer().positive()
}).or('description', 'entry_id');

const updateCategorySchema = Joi.object({
  category: Joi.string().trim().valid(...CATEGORY_TAXONOMY).required()
});

const chatRequestSchema = Joi.object({
  message: Joi.string().trim().min(1).max(2000).required(),
  client_date: calendarDate.optional()
});

module.exports = {
  clientSchema,
  workEntrySchema,
  updateWorkEntrySchema,
  duplicateWorkEntrySchema,
  updateClientSchema,
  projectSchema,
  updateProjectSchema,
  PROJECT_STATUSES,
  projectStatusSchema,
  emailSchema,
  predictDurationSchema,
  CATEGORY_TAXONOMY,
  categorizeRequestSchema,
  updateCategorySchema,
  chatRequestSchema
};
