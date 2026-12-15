const BayesClassifier = require('natural/lib/natural/classifiers/bayes_classifier');

const CATEGORIES = ['Development', 'Meeting', 'Admin', 'Support', 'Research', 'Other'];
const MIN_TRAINING_ENTRIES = 10;

const CATEGORY_MAP = new Map(
  CATEGORIES.map((category) => [category.toLowerCase(), category])
);

const KEYWORD_RULES = [
  {
    category: 'Development',
    keywords: [
      'code', 'coding', 'implement', 'feature', 'bug', 'bugfix', 'fix',
      'refactor', 'api', 'endpoint', 'frontend', 'backend', 'deploy',
      'deployment', 'test', 'testing', 'unit test', 'pull request', 'pr',
      'database', 'migration', 'schema', 'build', 'debug', 'script',
      'component', 'query', 'merge', 'ci', 'pipeline', 'release'
    ]
  },
  {
    category: 'Meeting',
    keywords: [
      'meeting', 'standup', 'stand-up', 'sync', 'call', 'retro',
      'retrospective', 'sprint', 'demo', '1:1', 'one-on-one', 'kickoff',
      'workshop', 'interview', 'presentation', 'huddle', 'check-in',
      'planning', 'review meeting', 'all-hands', 'townhall'
    ]
  },
  {
    category: 'Admin',
    keywords: [
      'invoice', 'billing', 'expense', 'expenses', 'timesheet', 'payroll',
      'admin', 'administrative', 'onboarding', 'paperwork', 'contract',
      'compliance', 'hr', 'budget', 'schedule', 'scheduling', 'report',
      'reporting', 'audit', 'procurement', 'vendor', 'email'
    ]
  },
  {
    category: 'Support',
    keywords: [
      'support', 'ticket', 'incident', 'oncall', 'on-call', 'triage',
      'customer', 'client issue', 'helpdesk', 'outage', 'troubleshoot',
      'troubleshooting', 'hotfix', 'escalation', 'pager', 'alert', 'sla'
    ]
  },
  {
    category: 'Research',
    keywords: [
      'research', 'investigate', 'investigation', 'spike', 'poc',
      'prototype', 'benchmark', 'evaluate', 'evaluation', 'architecture',
      'design doc', 'rfc', 'study', 'explore', 'analysis', 'learning',
      'feasibility', 'literature', 'experiment'
    ]
  }
];

// Per-user trained Naive Bayes classifier cache: userEmail -> { classifier, trainedCount, singleCategory }
const classifierCache = new Map();

function normalizeCategory(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  return CATEGORY_MAP.get(raw.trim().toLowerCase()) || null;
}

function classifyByRules(description) {
  const text = typeof description === 'string' ? description.toLowerCase() : '';
  if (!text.trim()) {
    return { category: 'Other', confidence: 0.3, source: 'rules' };
  }

  let bestCategory = 'Other';
  let bestScore = 0;
  let totalScore = 0;

  for (const rule of KEYWORD_RULES) {
    let score = 0;
    for (const keyword of rule.keywords) {
      if (keyword.includes(' ') || keyword.includes(':') || keyword.includes('-')) {
        if (text.includes(keyword)) {
          score += 2;
        }
      } else {
        const regex = new RegExp(`\\b${keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        if (regex.test(text)) {
          score += 1;
        }
      }
    }
    totalScore += score;
    if (score > bestScore) {
      bestScore = score;
      bestCategory = rule.category;
    }
  }

  if (bestScore === 0) {
    return { category: 'Other', confidence: 0.3, source: 'rules' };
  }

  const dominance = totalScore > 0 ? bestScore / totalScore : 0;
  const confidence = Math.min(0.9, Number((0.45 + dominance * 0.35 + Math.min(bestScore, 3) * 0.04).toFixed(2)));
  return { category: bestCategory, confidence, source: 'rules' };
}

function fetchLabeledEntries(db, userEmail) {
  return new Promise((resolve, reject) => {
    db.all(
      `SELECT description, category
       FROM work_entries
       WHERE user_email = ?
         AND category IS NOT NULL
         AND TRIM(category) != ''
         AND description IS NOT NULL
         AND TRIM(description) != ''`,
      [userEmail],
      (err, rows) => {
        if (err) {
          return reject(err);
        }
        resolve(rows || []);
      }
    );
  });
}

async function getOrTrainClassifier(db, userEmail) {
  if (classifierCache.has(userEmail)) {
    return classifierCache.get(userEmail);
  }

  const rows = await fetchLabeledEntries(db, userEmail);
  const labeled = rows
    .map((row) => ({
      description: row.description.trim(),
      category: normalizeCategory(row.category)
    }))
    .filter((row) => row.description && row.category);

  if (labeled.length < MIN_TRAINING_ENTRIES) {
    const entry = { classifier: null, trainedCount: labeled.length, singleCategory: null };
    classifierCache.set(userEmail, entry);
    return entry;
  }

  const distinctCategories = new Set(labeled.map((row) => row.category));
  if (distinctCategories.size === 1) {
    const onlyCategory = labeled[0].category;
    const entry = { classifier: null, trainedCount: labeled.length, singleCategory: onlyCategory };
    classifierCache.set(userEmail, entry);
    return entry;
  }

  const classifier = new BayesClassifier();
  for (const row of labeled) {
    classifier.addDocument(row.description, row.category);
  }
  classifier.train();

  const entry = { classifier, trainedCount: labeled.length, singleCategory: null };
  classifierCache.set(userEmail, entry);
  return entry;
}

async function suggestCategory(db, userEmail, description) {
  const text = typeof description === 'string' ? description.trim() : '';
  if (!text) {
    return { category: 'Other', confidence: 0.3, source: 'rules' };
  }

  const cached = await getOrTrainClassifier(db, userEmail);

  if (cached.singleCategory) {
    return { category: cached.singleCategory, confidence: 0.9, source: 'classifier' };
  }

  if (!cached.classifier) {
    return classifyByRules(text);
  }

  const classifications = cached.classifier.getClassifications(text);
  if (!classifications || classifications.length === 0) {
    return classifyByRules(text);
  }

  const total = classifications.reduce((sum, item) => sum + item.value, 0);
  const top = classifications[0];
  const confidence = total > 0
    ? Number(Math.min(0.99, Math.max(0.01, top.value / total)).toFixed(2))
    : 0.5;

  return {
    category: top.label,
    confidence,
    source: 'classifier'
  };
}

function invalidateUserCache(userEmail) {
  if (userEmail) {
    classifierCache.delete(userEmail);
  }
}

function clearCache() {
  classifierCache.clear();
}

module.exports = {
  CATEGORIES,
  MIN_TRAINING_ENTRIES,
  normalizeCategory,
  classifyByRules,
  suggestCategory,
  invalidateUserCache,
  clearCache
};
