import { toVercelHandler } from '../server/http/route.js';
import { setupRoute } from '../server/routes/setup.js';

export default toVercelHandler(setupRoute);
