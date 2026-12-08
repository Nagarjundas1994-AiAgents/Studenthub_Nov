import cds from '@sap/cds';

const { SELECT } = cds.ql;

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

const PARTNER_COLUMNS = [
  'BusinessPartner',
  'BusinessPartnerFullName',
  'BusinessPartnerCategory',
  'BusinessPartnerUUID'
];

function toLimit(value, fallback = DEFAULT_LIMIT) {
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit <= 0) {
    return fallback;
  }
  return Math.min(limit, MAX_LIMIT);
}

function pickPartnerFields(partner) {
  return {
    BusinessPartner: partner.BusinessPartner,
    BusinessPartnerFullName: partner.BusinessPartnerFullName,
    BusinessPartnerCategory: partner.BusinessPartnerCategory,
    BusinessPartnerUUID: partner.BusinessPartnerUUID
  };
}

export default class BusinessPartnerToolsService extends cds.ApplicationService {
  async init() {
    // DavidS4Service owns the S/4 connection and read handlers; these tools
    // only forward the call and shape the result for the agent.
    const s4Service = await cds.connect.to('DavidS4Service');

    this.on('search_business_partners', async (req) => {
      const { name } = req.data;
      const partners = await s4Service.send('searchBusinessPartnersByName', { name });
      return (partners || [])
        .slice(0, toLimit(req.data.limit))
        .map((partner) => pickPartnerFields(partner));
    });

    this.on('get_business_partner', async (req) => {
      const { BusinessPartner } = req.data;
      const [partner] = await s4Service.run(
        SELECT.from(s4Service.entities.DavidBusinessPartners)
          .columns(PARTNER_COLUMNS)
          .where({ BusinessPartner })
          .limit(1)
      );

      if (!partner) {
        return req.reject(404, `Business partner ${BusinessPartner} not found`);
      }
      return partner;
    });

    this.on('get_latest_business_partners', (req) => {
      return s4Service.run(
        SELECT.from(s4Service.entities.DavidBusinessPartners)
          .columns(PARTNER_COLUMNS)
          .orderBy({ CreationDate: 'desc' })
          .limit(toLimit(req.data.count))
      );
    });

    return super.init();
  }
}
