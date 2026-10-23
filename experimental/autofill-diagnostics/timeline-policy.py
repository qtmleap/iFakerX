import math
import re
import uuid

PHASES = set('prepareTextEnter prepareTextExit prepareListEnter prepareListExit preparePasswordEnter preparePasswordExit completeTextEnter completeTextReturn completeTextCallback completeCredentialEnter completeCredentialReturn providerViewLoaded providerViewAppeared providerViewDisappeared otherPassword cancel lifecycle receiverLoaded receiverAppeared receiverState receiverInput receiverClear'.split())
FLAGS = set('expired windowAttached sceneForeground sceneActive presented nameFirstResponder addressFirstResponder emailFirstResponder nameFilled addressFilled emailFilled nameIsLiteral'.split())
COUNTS = set('seq flushedSeq heartbeats mainAcks mainBlockedMs maxMainBlockedMs writeOK writeFailed ingressDropped ringOverwritten'.split())
KEYS = COUNTS | {'schema', 'session', 'pid', 'build', 'role', 'uptime', 'events', 'lastMainAckUptime'}
CHECKS = set('onePassword_enabled text_request telemetry_gate action_dispatched receiver_uncovered text_exact text_stable others_empty evidence_captured fields_cleared provider_settings_preserved'.split())


def number(value):
    return type(value) in {int, float} and math.isfinite(value) and value >= 0


def valid_document(value):
    if not isinstance(value, dict) or set(value) != KEYS:
        return False
    try:
        uuid.UUID(value['session'])
    except (ValueError, TypeError, AttributeError):
        return False
    if type(value['schema']) is not int or value['schema'] != 1 or type(value['pid']) is not int or value['pid'] <= 0:
        return False
    if type(value['build']) is not int or value['build'] < 0 or type(value['role']) is not str or value['role'] not in {'provider', 'receiver'}:
        return False
    if not number(value['uptime']) or not number(value['lastMainAckUptime']) or value['lastMainAckUptime'] > value['uptime']:
        return False
    if any(type(value[key]) is not int or value[key] < 0 for key in COUNTS):
        return False
    events = value['events']
    if not isinstance(events, list) or len(events) > 128 or value['flushedSeq'] > value['seq']:
        return False
    previous = 0
    for event in events:
        if not isinstance(event, dict) or set(event) != {'seq', 't', 'main', 'phase', 'flags'}:
            return False
        if type(event['seq']) is not int or not previous < event['seq'] <= value['seq']:
            return False
        if not number(event['t']) or event['t'] > value['uptime'] or type(event['main']) is not bool:
            return False
        if type(event['phase']) is not str or event['phase'] not in PHASES or not isinstance(event['flags'], dict):
            return False
        if not set(event['flags']) <= FLAGS or any(type(flag) is not bool for flag in event['flags'].values()):
            return False
        previous = event['seq']
    return value['ringOverwritten'] == value['seq'] - len(events)


def parse_checks(raw):
    result = {}
    for key, flag in re.findall(r'^timeline_([A-Za-z_]+)=(true|false)$', raw, re.M):
        result[key] = result.get(key, True) and flag == 'true'
    return result


def healthy(value):
    return valid_document(value) and value['writeFailed'] == 0 and value['ingressDropped'] == 0


def provider_ready(value):
    return healthy(value) and value['role'] == 'provider' and value['build'] == 29 and any(
        event['phase'] == 'prepareTextExit' for event in value['events'])


def phase_sequence(value):
    events = value['events']
    positions = {phase: [event['seq'] for event in events if event['phase'] == phase]
                 for phase in ['prepareTextEnter', 'prepareTextExit', 'completeTextEnter', 'completeTextReturn']}
    if any(len(positions[phase]) != 1 for phase in positions):
        return False
    ordered = [positions[phase][0] for phase in positions]
    return ordered == sorted(ordered)


def main_progress(before, current):
    return healthy(current) and current['session'] == before['session'] and current['pid'] == before['pid'] and (
        current['uptime'] > before['uptime'] and current['heartbeats'] > before['heartbeats']
        and current['mainAcks'] > before['mainAcks'] and current['mainBlockedMs'] < 1500)


def dispatch_ready(first, current, fresh):
    roles = {'provider', 'receiver'}
    return set(first) == roles and set(current) == roles and set(fresh) == roles and (
        provider_ready(current['provider']) and all(main_progress(first[role], current[role]) for role in roles))


def capture_ready(before, current):
    if set(before) != {'provider', 'receiver'} or set(current) != {'provider', 'receiver'}:
        return False
    if any(not healthy(current[role]) or current[role]['session'] != before[role]['session']
           or current[role]['pid'] != before[role]['pid'] for role in before):
        return False
    provider = current['provider']
    entered = [event for event in provider['events'] if event['phase'] == 'completeTextEnter'
               and event['seq'] > before['provider']['seq']]
    receiver = current['receiver']
    return bool(entered) and receiver['uptime'] >= entered[-1]['t'] + 1 and (
        receiver['heartbeats'] > before['receiver']['heartbeats'])


def acceptance(exit_code, checks, providers, receivers, before=None, captured=False):
    if exit_code != 0 or any(checks.get(key) is not True for key in CHECKS) or not before or not captured:
        return False
    for provider in providers:
        if not provider_ready(provider) or not phase_sequence(provider):
            continue
        if provider['session'] != before['provider']['session'] or provider['pid'] != before['provider']['pid']:
            continue
        entered = next(event for event in provider['events'] if event['phase'] == 'completeTextEnter')
        if entered['seq'] <= before['provider']['seq']:
            continue
        started = entered['t']
        for receiver in receivers:
            if not healthy(receiver) or receiver['role'] != 'receiver' or receiver['build'] != 13:
                continue
            if provider['flushedSeq'] != provider['seq'] or receiver['flushedSeq'] != receiver['seq']:
                continue
            if provider['ringOverwritten'] or receiver['ringOverwritten']:
                continue
            initial = before['receiver']
            if receiver['session'] != initial['session'] or receiver['pid'] != initial['pid']:
                continue
            initial_states = [event['flags'] for event in initial['events'] if 'nameFilled' in event['flags']]
            if not initial_states or any(initial_states[-1].get(key) is not False for key in ['nameFilled', 'addressFilled', 'emailFilled']):
                continue
            matches = [event for event in receiver['events'] if event['t'] >= started
                       and event['seq'] > initial['seq'] and event['phase'] in {'receiverInput', 'receiverState'}
                       and event['flags'].get('nameIsLiteral') is True
                       and event['flags'].get('addressFilled') is False
                       and event['flags'].get('emailFilled') is False]
            if matches:
                return True
    return False


def classify(providers, receivers):
    phases = sorted({event['phase'] for item in providers for event in item.get('events', [])})
    if not providers or not receivers:
        return 'missingProcessEvidence'
    if any(not healthy(item) for item in providers + receivers):
        return 'unreliableTelemetry'
    if 'completeTextEnter' not in phases:
        return 'beforeCompletionInvocation'
    if 'completeTextReturn' not in phases:
        return 'completionReturnNotObserved'
    if any(event['flags'].get('nameIsLiteral') is True for item in receivers for event in item['events']):
        return 'recipientLiteralObservedNeedsUiAcceptance'
    returned = max(event['t'] for item in providers for event in item['events'] if event['phase'] == 'completeTextReturn')
    live = [item for item in receivers if item['uptime'] >= returned + 1 and item['lastMainAckUptime'] > returned
            and item['heartbeats'] >= 3
            and item['mainAcks'] >= 3 and item['mainBlockedMs'] < 1500]
    return 'completionReturnedRecipientEmptyMainResponsive' if live else 'completionReturnedRecipientEmptyLivenessUncertain'
