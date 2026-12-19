const router = require('express').Router();
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { stations } = require('../../grodno-services.json');
const ids = new Set(stations.map(place => place.id));

router.get('/', (req, res) => {
  const ratings = db.prepare(`SELECT place_id, ROUND(AVG(rating), 1) AS score, COUNT(*) AS votes
    FROM service_reviews GROUP BY place_id`).all();
  res.json({ratings});
});

const path = '/:kind/:number';
router.use(path, (req, res, next) => {
  const id = req.params.kind + '/' + req.params.number;
  if (!ids.has(id)) return res.status(404).json({error:'Место не найдено'});
  req.placeId = id;
  res.set('Cache-Control', 'private, no-store');
  next();
});

function list(req, res) {
  const reviews = db.prepare(`SELECT u.name, r.rating, r.comment, r.updated_at, r.user_id = ? AS mine
    FROM service_reviews r JOIN users u ON u.id = r.user_id
    WHERE place_id = ? ORDER BY mine DESC, updated_at DESC, r.user_id`).all(req.user?.id ?? 0, req.placeId);
  res.json({reviews});
}

router.get(path, list);
router.put(path, requireAuth, (req, res) => {
  const {rating, comment = ''} = req.body || {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || typeof comment !== 'string' || comment.length > 1000) {
    return res.status(400).json({error:'Выберите оценку от 1 до 5 и оставьте не более 1000 символов.'});
  }
  db.prepare(`INSERT INTO service_reviews (place_id, user_id, rating, comment) VALUES (?, ?, ?, ?)
    ON CONFLICT(place_id,user_id) DO UPDATE SET rating=excluded.rating,
      comment=excluded.comment, updated_at=datetime('now')`).run(req.placeId, req.user.id, rating, comment.trim());
  list(req, res);
});

router.delete(path, requireAuth, (req, res) => {
  db.prepare('DELETE FROM service_reviews WHERE place_id = ? AND user_id = ?').run(req.placeId, req.user.id);
  list(req, res);
});

module.exports = router;
