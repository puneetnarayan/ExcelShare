import { toVercelHandler } from '../../server/http/route.js';
import { vendorSheetsRouter } from '../../server/routes/vendor-sheets.js';

export default toVercelHandler(vendorSheetsRouter.route);
