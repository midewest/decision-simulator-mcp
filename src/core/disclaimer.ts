/**
 * The standard disclaimer attached to every simulation and sensitivity
 * response. Deliberately domain-agnostic wording (see DECISIONS.md): the
 * architecture test forbids naming any concrete domain inside src/core.
 */
export const DISCLAIMER =
  'This is a simplified decision-support model, not professional advice of any kind. ' +
  'Trials use simple distributions with no fat tails; draws are independent except where an ' +
  'explicit correlation parameter couples paired outcomes. ' +
  'Fields listed in subjective_inputs are user or model estimates, not facts. ' +
  'Verify assumptions before acting on any number here.';
