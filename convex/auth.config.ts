const issuer = process.env.POMERIUM_ISSUER;
const audience = process.env.POMERIUM_AUDIENCE;
if (!issuer || !audience) throw new Error("POMERIUM_ISSUER and POMERIUM_AUDIENCE are required");

const authConfig = {
  providers: [
    {
      domain: issuer,
      applicationID: audience,
    },
  ],
};

export default authConfig;
