// @ts-check
// Every tool, from reading to rewriting: the order tools/list shows them in.
/** @type {import('../tool').Tool[]} */
module.exports = [...require('./read'), ...require('./write'), ...require('./remote'), ...require('./rewrite')];
