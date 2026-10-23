require 'base64'
require 'cfpropertylist'
require 'fileutils'
require 'json'
require 'openssl'
require 'time'

module IfakerxProvisioning
  class Failure < StandardError; end
  class UncertainOutcome < Failure; end

  TEAM_ID = '5Q94QJ7G98'.freeze
  CERTIFICATE_ID = '9J7DFMG89C'.freeze
  CERTIFICATE_SERIAL = '44129DCD10ABB82E7BCC81AD7F91CE20'.freeze
  PROFILE_TYPE = 'IOS_APP_STORE'.freeze
  UUID_PATTERN = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/
  APP_IDENTIFIER = 'jp.qleap.ifakerx'.freeze
  TARGETS = [
    { identifier: APP_IDENTIFIER, bundle_name: 'iFakerX', profile_name: 'iFakerX App Store' },
    { identifier: "#{APP_IDENTIFIER}.Extension", bundle_name: 'iFakerX Extension', profile_name: 'iFakerX Extension App Store' }
  ].freeze

  def self.checked_path(path, label)
    value = path.to_s
    raise Failure, "#{label} must be a normalized absolute path" unless value.start_with?('/') && !value.include?("\0") && value == File.expand_path(value)
    value
  end

  def self.real_directory?(path)
    File.directory?(path) && !File.symlink?(path) && File.realpath(path) == path
  end

  def self.checked_journal_path(path)
    full = checked_path(path, 'Journal path')
    raise Failure, 'Journal parent must be an existing real directory' unless real_directory?(File.dirname(full))
    raise Failure, 'Journal path must be new' if File.exist?(full) || File.symlink?(full)
    full
  end

  def self.checked_install_directory(path)
    directory = checked_path(path, 'Install directory')
    exists = File.exist?(directory) || File.symlink?(directory)
    raise Failure, 'Install directory must be a real directory or have a real parent' unless real_directory?(exists ? directory : File.dirname(directory))
    directory
  end

  class Journal
    def self.create(path)
      full = IfakerxProvisioning.checked_journal_path(path)
      new(File.open(full, File::WRONLY | File::CREAT | File::EXCL | File::NOFOLLOW, 0o600))
    rescue SystemCallError
      raise Failure, 'Journal cannot be created'
    end

    def initialize(io)
      @io = io
    end

    def record(event)
      @io.write(JSON.generate(event) + "\n")
      @io.flush
      @io.fsync
    end

    def close
      @io.close
    end
  end

  def self.certificate_der(client, now)
    metadata = client.certificate(CERTIFICATE_ID)
    raise Failure, 'Pinned certificate is unavailable' unless metadata
    raise Failure, 'Pinned certificate is not a distribution certificate' unless %w[IOS_DISTRIBUTION DISTRIBUTION].include?(metadata[:type])
    certificate = OpenSSL::X509::Certificate.new(Base64.strict_decode64(metadata[:content].to_s))
    organizational_unit = certificate.subject.to_a.find { |name, _value, _type| name == 'OU' }&.at(1)
    raise Failure, 'Pinned certificate team mismatch' unless organizational_unit == TEAM_ID
    raise Failure, 'Pinned certificate serial mismatch' unless certificate.serial.to_s(16).upcase.rjust(32, '0') == CERTIFICATE_SERIAL
    raise Failure, 'Pinned certificate serial metadata mismatch' if metadata[:serial] && metadata[:serial].to_s.upcase.rjust(32, '0') != CERTIFICATE_SERIAL
    raise Failure, 'Pinned certificate is not currently valid' unless certificate.not_before <= now && now < certificate.not_after
    certificate.to_der
  rescue ArgumentError, OpenSSL::X509::CertificateError
    raise Failure, 'Pinned certificate content is invalid'
  end

  def self.resolve_bundle(client, target)
    all = client.bundle_ids
    exact = all.select { |bundle| bundle[:identifier] == target[:identifier] }
    raise Failure, "Ambiguous bundle identifier #{target[:identifier]}" if exact.length > 1
    collision = all.any? { |bundle| bundle[:identifier] != target[:identifier] && bundle[:name] == target[:bundle_name] }
    raise Failure, "Bundle name collision for #{target[:identifier]}" if collision
    bundle = exact.first
    raise Failure, "Unexpected bundle platform for #{target[:identifier]}" if bundle && !%w[IOS UNIVERSAL].include?(bundle[:platform])
    bundle
  end

  def self.eligible?(profile, bundle, now)
    profile[:bundle_id_id] == bundle[:id] && profile[:type] == PROFILE_TYPE && profile[:state] == 'ACTIVE' &&
      profile[:expiration] && profile[:expiration] > now && profile[:certificate_ids] == [CERTIFICATE_ID]
  end

  def self.resolve_profile(client, target, bundle, now)
    profiles = client.profiles
    named = profiles.select { |profile| profile[:name] == target[:profile_name] }
    eligible = bundle ? profiles.select { |profile| eligible?(profile, bundle, now) } : []
    raise Failure, "Ambiguous profiles for #{target[:identifier]}" if eligible.length > 1
    raise Failure, "Profile name collision for #{target[:identifier]}" if named.any? { |profile| !eligible.include?(profile) }
    eligible.first
  end

  def self.verified_profile(profile, target, certificate_der, now)
    pkcs7 = OpenSSL::PKCS7.new(Base64.strict_decode64(profile[:content].to_s))
    raise Failure, "Profile signature invalid for #{target[:identifier]}" unless pkcs7.verify([], OpenSSL::X509::Store.new, nil, OpenSSL::PKCS7::NOVERIFY)
    document = CFPropertyList.native_types(CFPropertyList::List.new(data: pkcs7.data).value)
    expiration = document['ExpirationDate']
    expiration = expiration.to_time if expiration.respond_to?(:to_time)
    entitlements = document['Entitlements'] || {}
    problems = []
    problems << 'uuid' unless UUID_PATTERN.match?(profile[:uuid].to_s) && document['UUID'] == profile[:uuid]
    problems << 'team' unless document['TeamIdentifier'] == [TEAM_ID]
    problems << 'identifier' unless entitlements['application-identifier'] == "#{TEAM_ID}.#{target[:identifier]}"
    problems << 'expiry' unless expiration.is_a?(Time) && expiration > now
    problems << 'type' if document.key?('ProvisionedDevices') || document['ProvisionsAllDevices'] || entitlements['get-task-allow'] != false
    problems << 'certificate' unless Array(document['DeveloperCertificates']).map { |data| data.to_s.b }.include?(certificate_der.b)
    raise Failure, "Profile content mismatch for #{target[:identifier]}: #{problems.join(',')}" unless problems.empty?
    { uuid: profile[:uuid], bytes: pkcs7.to_der }
  rescue ArgumentError, OpenSSL::PKCS7::PKCS7Error, CFFormatError
    raise Failure, "Profile content invalid for #{target[:identifier]}"
  end

  def self.write_once(journal, operation, target)
    journal.record(event: 'intent', operation: operation, identifier: target[:identifier])
    result = yield
    journal.record(event: 'result', operation: operation, identifier: target[:identifier])
    result
  rescue StandardError
    journal.record(event: 'unknown', operation: operation, identifier: target[:identifier])
    raise UncertainOutcome, "Outcome of #{operation} for #{target[:identifier]} is unknown; reconcile with a fresh dry-run, do not retry"
  end

  def self.install(directory, verified)
    directory = checked_install_directory(directory)
    Dir.mkdir(directory, 0o700) unless File.exist?(directory)
    raise Failure, 'Install directory must be a real directory' unless real_directory?(directory)
    verified.each do |entry|
      raise Failure, 'Profile identifier is not a canonical UUID' unless UUID_PATTERN.match?(entry[:uuid].to_s)
      destination = File.join(directory, "#{entry[:uuid]}.mobileprovision")
      raise Failure, 'Install path must not be a symlink' if File.symlink?(destination)
      if File.exist?(destination)
        raise Failure, 'A different profile already exists at the install path' unless File.file?(destination) && File.binread(destination) == entry[:bytes]
      else
        File.open(destination, File::WRONLY | File::CREAT | File::EXCL | File::NOFOLLOW, 0o600) { |file| file.write(entry[:bytes]) }
      end
    end
  end

  def self.run(client, apply: false, journal_path: nil, install_directory: nil, now: Time.now.utc)
    certificate = certificate_der(client, now)
    states = TARGETS.map do |target|
      bundle = resolve_bundle(client, target)
      { target: target, bundle: bundle, profile: resolve_profile(client, target, bundle, now) }
    end
    plan = states.map do |state|
      { identifier: state[:target][:identifier], bundle: state[:bundle] ? 'reuse' : 'create', profile: state[:profile] ? 'reuse' : 'create' }
    end
    states.each { |state| raise Failure, "Profile identifier is not a canonical UUID for #{state[:target][:identifier]}" if state[:profile] && !UUID_PATTERN.match?(state[:profile][:uuid].to_s) }
    return { apply: false, plan: plan, installed: false } unless apply
    raise Failure, 'Apply requires a journal path and install directory' unless journal_path && install_directory
    checked_journal_path(journal_path)
    checked_install_directory(install_directory)
    journal = Journal.create(journal_path)
    begin
      verified = states.map do |state|
        target = state[:target]
        bundle = state[:bundle]
        unless bundle
          write_once(journal, 'create_bundle_id', target) { client.create_bundle_id(name: target[:bundle_name], identifier: target[:identifier]) }
          bundle = resolve_bundle(client, target) or raise UncertainOutcome, "Created bundle identifier for #{target[:identifier]} cannot be confirmed"
        end
        profile = state[:profile]
        profile ||= resolve_profile(client, target, bundle, now)
        unless profile
          write_once(journal, 'create_profile', target) { client.create_profile(name: target[:profile_name], bundle_id_id: bundle[:id], certificate_id: CERTIFICATE_ID) }
          profile = resolve_profile(client, target, bundle, now) or raise UncertainOutcome, "Created profile for #{target[:identifier]} cannot be confirmed"
        end
        verified_profile(profile, target, certificate, now)
      end
      install(install_directory, verified)
    ensure
      journal.close
    end
    { apply: true, plan: plan, installed: true }
  end
end

