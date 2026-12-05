import { toVercelHandler } from '../../server/http/route.js';
import { meRoute } from '../../server/routes/auth.js';

export default toVercelHandler(meRoute);
