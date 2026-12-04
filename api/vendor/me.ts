import { toVercelHandler } from '../../server/http/route.js';
import { vendorMeRoute } from '../../server/routes/vendor-self.js';

export default toVercelHandler(vendorMeRoute);
