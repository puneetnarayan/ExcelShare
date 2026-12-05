import { toVercelHandler } from '../../server/http/route.js';
import { healthDbRoute } from '../../server/routes/health.js';

export default toVercelHandler(healthDbRoute);
