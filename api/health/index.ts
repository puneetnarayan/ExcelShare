import { toVercelHandler } from '../../server/http/route.js';
import { healthRoute } from '../../server/routes/health.js';

export default toVercelHandler(healthRoute);
