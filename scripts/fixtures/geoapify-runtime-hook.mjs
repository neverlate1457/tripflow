// Synthetic built-server regression only. No real provider traffic or key logging.
import { appendFileSync } from 'node:fs';
globalThis.fetch = async input => {
  const url = new URL(String(input));
  if (url.hostname !== 'api.geoapify.com') throw new Error('Unexpected external request in isolated regression');
  const expected = process.env.GEOAPIFY_API_KEY?.trim();
  if (!expected || url.searchParams.get('apiKey') !== expected) throw new Error('Synthetic runtime key was not forwarded');
  appendFileSync(process.env.GEOAPIFY_TEST_CALLS, JSON.stringify({path:url.pathname,keyForwarded:true})+'\n');
  if (process.env.GEOAPIFY_TEST_MODE === 'error') return new Response('Synthetic upstream outage',{status:503});
  return Response.json({features:[{properties:{place_id:'synthetic-cape',name:'Cape Manzamo',formatted:'Synthetic Okinawa',categories:['tourism.attraction']},geometry:{type:'Point',coordinates:[127.7,26.2]}}]});
};
