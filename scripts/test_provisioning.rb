require 'minitest/autorun'
require 'tmpdir'
require 'digest'
require 'fileutils'
require 'cfpropertylist'
require File.expand_path('../fastlane/provisioning.rb', __dir__)

class FakeClient
  attr_reader :posts
  attr_accessor :bundles, :profile_list, :certificate_data, :fail_on

  def initialize(certificate_data:)
    @posts = []
    @bundles = []
    @profile_list = []
    @certificate_data = certificate_data
  end

  def certificate(_identifier)
    @certificate_data
  end

  def bundle_ids
    @bundles
  end

  def profiles
    @profile_list
  end

  def create_bundle_id(name:, identifier:)
    @posts << [:bundle, identifier]
    raise IOError, 'timeout' if @fail_on == :bundle
    @bundles << { id: "B#{@bundles.length}", identifier: identifier, name: name, platform: 'IOS' }
  end

  def create_profile(name:, bundle_id_id:, certificate_id:)
    @posts << [:profile, bundle_id_id]
    raise IOError, 'timeout' if @fail_on == :profile
    @profile_list << Fixtures.profile_metadata(name: name, bundle: @bundles.find { |b| b[:id] == bundle_id_id }, certificate: @certificate_data)
  end
end

module Fixtures
  NOW = Time.utc(2026, 10, 16)
  KEY = OpenSSL::PKey::RSA.new(2048)

  def self.certificate(team: IfakerxProvisioning::TEAM_ID, serial: IfakerxProvisioning::CERTIFICATE_SERIAL.to_i(16), not_after: NOW + 86_400 * 300)
    cert = OpenSSL::X509::Certificate.new
    cert.version = 2
    cert.serial = serial
    cert.subject = cert.issuer = OpenSSL::X509::Name.parse("/CN=Test Distribution/OU=#{team}")
    cert.public_key = KEY.public_key
    cert.not_before = NOW - 86_400
    cert.not_after = not_after
    cert.sign(KEY, OpenSSL::Digest.new('SHA256'))
    cert
  end

  def self.certificate_data(cert = certificate, type: 'IOS_DISTRIBUTION')
    { type: type, serial: cert.serial.to_s(16).upcase.rjust(32, '0'), content: Base64.strict_encode64(cert.to_der) }
  end

  def self.uuid(identifier)
    hex = Digest::SHA256.hexdigest(identifier)
    [hex[0, 8], hex[8, 4], hex[12, 4], hex[16, 4], hex[20, 12]].join('-')
  end

  def self.cms(identifier, cert, uuid: uuid(identifier), team: IfakerxProvisioning::TEAM_ID, expiration: NOW + 86_400 * 100, devices: false, certificates: [cert])
    document = { 'UUID' => uuid, 'TeamIdentifier' => [team], 'ExpirationDate' => expiration,
                 'DeveloperCertificates' => certificates.map { |c| CFPropertyList::Blob.new(c.to_der) },
                 'Entitlements' => { 'application-identifier' => "#{team}.#{identifier}", 'get-task-allow' => false } }
    document['ProvisionedDevices'] = ['x'] if devices
    plist = CFPropertyList::List.new
    plist.value = CFPropertyList.guess(document)
    Base64.strict_encode64(OpenSSL::PKCS7.sign(cert, KEY, plist.to_str(CFPropertyList::List::FORMAT_XML), [], OpenSSL::PKCS7::BINARY).to_der)
  end

  def self.bundle(identifier, id: nil)
    name = identifier.end_with?('.Extension') ? 'iFakerX Extension' : 'iFakerX'
    { id: id || "B-#{identifier}", identifier: identifier, name: name, platform: 'IOS' }
  end

  def self.profile_metadata(name:, bundle:, certificate:, **overrides)
    identifier = bundle[:identifier]
    cert = OpenSSL::X509::Certificate.new(Base64.strict_decode64(certificate[:content]))
    { id: "P-#{identifier}", name: name, uuid: uuid(identifier), state: 'ACTIVE', type: 'IOS_APP_STORE',
      expiration: NOW + 86_400 * 100, content: cms(identifier, cert), bundle_id_id: bundle[:id],
      certificate_ids: [IfakerxProvisioning::CERTIFICATE_ID] }.merge(overrides)
  end
end

class ProvisioningTest < Minitest::Test
  T = IfakerxProvisioning

  def setup
    @directory = File.realpath(Dir.mktmpdir('provisioning-test'))
    @certificate = Fixtures.certificate
    @client = FakeClient.new(certificate_data: Fixtures.certificate_data(@certificate))
  end

  def teardown
    FileUtils.remove_entry(@directory)
  end

  def run_apply(journal: File.join(@directory, 'journal.jsonl'))
    T.run(@client, apply: true, journal_path: journal, install_directory: File.join(@directory, 'profiles'), now: Fixtures::NOW)
  end

  def seed_bundles
    @client.bundles = T::TARGETS.map { |target| Fixtures.bundle(target[:identifier]) }
  end

  def seed_profiles
    @client.profile_list = T::TARGETS.zip(@client.bundles).map { |t, b| Fixtures.profile_metadata(name: t[:profile_name], bundle: b, certificate: @client.certificate_data) }
  end

  def test_dry_run_plans_creation_with_zero_posts_and_no_files
    result = T.run(@client, now: Fixtures::NOW)
    assert_equal %w[create create], result[:plan].map { |p| p[:bundle] }
    assert_empty @client.posts
    assert_empty Dir.children(@directory)
  end

  def test_apply_requires_journal_and_install_directory
    assert_raises(T::Failure) { T.run(@client, apply: true, now: Fixtures::NOW) }
    assert_empty @client.posts
  end

  def test_universal_existing_bundle_is_reused_with_ios_store_profiles
    @client.bundles = [Fixtures.bundle(T::APP_IDENTIFIER).merge(platform: 'UNIVERSAL')]
    assert_equal %w[reuse create], T.run(@client, now: Fixtures::NOW)[:plan].map { |entry| entry[:bundle] }
    run_apply
    assert_equal [[:profile, "B-#{T::APP_IDENTIFIER}"], [:bundle, "#{T::APP_IDENTIFIER}.Extension"], [:profile, 'B1']], @client.posts
    assert @client.profile_list.all? { |profile| profile[:type] == 'IOS_APP_STORE' && profile[:certificate_ids] == [T::CERTIFICATE_ID] }
    assert_equal 2, Dir.children(File.join(@directory, 'profiles')).length
  end

  def test_newly_created_universal_bundles_are_resolved_without_duplicate_posts
    @client.define_singleton_method(:create_bundle_id) do |name:, identifier:|
      @posts << [:bundle, identifier]
      @bundles << { id: "B#{@bundles.length}", identifier: identifier, name: name, platform: 'UNIVERSAL' }
    end
    run_apply
    assert_equal T::TARGETS.map { |target| target[:identifier] }, @client.posts.select { |entry| entry.first == :bundle }.map(&:last)
    assert_equal 4, @client.posts.length
    assert_equal 2, Dir.children(File.join(@directory, 'profiles')).length
  end

  def test_unexpected_platforms_still_fail_without_writes
    ['MAC_OS', 'TV_OS', nil, 'ios', ''].each do |platform|
      @client.bundles = [Fixtures.bundle(T::APP_IDENTIFIER).merge(platform: platform)]
      assert_raises(T::Failure, platform.inspect) { T.run(@client, now: Fixtures::NOW) }
    end
    assert_empty @client.posts
  end

  def test_certificate_mismatches_fail_before_any_post
    {
      team: Fixtures.certificate(team: 'OTHERTEAM1'),
      serial: Fixtures.certificate(serial: 7),
      expired: Fixtures.certificate(not_after: Fixtures::NOW - 1)
    }.each do |label, cert|
      @client.certificate_data = Fixtures.certificate_data(cert)
      assert_raises(T::Failure, label.to_s) { run_apply(journal: File.join(@directory, "#{label}.jsonl")) }
    end
    @client.certificate_data = Fixtures.certificate_data(@certificate, type: 'IOS_DEVELOPMENT')
    assert_raises(T::Failure) { T.run(@client, now: Fixtures::NOW) }
    assert_empty @client.posts
  end

  def test_bundle_name_collision_and_wrong_platform_and_ambiguity_fail
    @client.bundles = [Fixtures.bundle('com.other.app').merge(name: 'iFakerX')]
    assert_raises(T::Failure) { T.run(@client, now: Fixtures::NOW) }
    @client.bundles = [Fixtures.bundle(T::APP_IDENTIFIER).merge(platform: 'MAC_OS')]
    assert_raises(T::Failure) { T.run(@client, now: Fixtures::NOW) }
    @client.bundles = [Fixtures.bundle(T::APP_IDENTIFIER), Fixtures.bundle(T::APP_IDENTIFIER, id: 'dup')]
    assert_raises(T::Failure) { T.run(@client, now: Fixtures::NOW) }
    assert_empty @client.posts
  end

  def test_profile_metadata_mismatches_are_not_reused_and_collisions_fail
    seed_bundles
    seed_profiles
    [{ state: 'INVALID' }, { type: 'IOS_APP_DEVELOPMENT' }, { expiration: Fixtures::NOW - 1 }, { certificate_ids: ['OTHER'] }, { bundle_id_id: 'other' }].each do |change|
      @client.profile_list[0] = @client.profile_list[0].merge(change)
      assert_raises(T::Failure, change.inspect) { T.run(@client, now: Fixtures::NOW) } # same name but ineligible => collision
    end
    assert_empty @client.posts
  end

  def test_downloaded_content_must_match_metadata_and_pinned_certificate
    seed_bundles
    seed_profiles
    other = Fixtures.certificate(serial: 99)
    app = T::TARGETS[0][:identifier]
    [Fixtures.cms(app, @certificate, team: 'OTHERTEAM1'), Fixtures.cms(app, @certificate, uuid: 'other-uuid'),
     Fixtures.cms(app, @certificate, expiration: Fixtures::NOW - 1), Fixtures.cms(app, @certificate, devices: true),
     Fixtures.cms(app, @certificate, certificates: [other]), Fixtures.cms(T::TARGETS[1][:identifier], @certificate, uuid: Fixtures.uuid(app)),
     Base64.strict_encode64('not cms')].each_with_index do |content, index|
      @client.profile_list[0] = @client.profile_list[0].merge(content: content)
      assert_raises(T::Failure, "case #{index}") { run_apply(journal: File.join(@directory, "j#{index}.jsonl")) }
    end
    refute File.exist?(File.join(@directory, 'profiles')), 'nothing may be installed after validation failure'
  end

  def test_existing_valid_resources_are_reused_without_posts_and_installed
    seed_bundles
    seed_profiles
    result = run_apply
    assert_empty @client.posts
    assert result[:installed]
    assert_equal 2, Dir.children(File.join(@directory, 'profiles')).length
  end

  def test_journal_intent_is_durable_before_each_post_and_journal_must_be_fresh
    journal = File.join(@directory, 'journal.jsonl')
    observed = []
    @client.define_singleton_method(:create_bundle_id) do |name:, identifier:|
      observed << File.read(journal)
      @posts << [:bundle, identifier]
      @bundles << { id: "B#{@bundles.length}", identifier: identifier, name: name, platform: 'IOS' }
    end
    run_apply(journal: journal)
    assert_match(/"intent".*"create_bundle_id".*"jp.qleap.ifakerx"/, observed.first)
    assert_equal [:bundle, :bundle, :profile, :profile].sort, @client.posts.map(&:first).sort
    assert_raises(T::Failure) { run_apply(journal: journal) }
  end

  def test_uncertain_post_outcome_is_journaled_and_never_retried
    @client.fail_on = :bundle
    assert_raises(T::UncertainOutcome) { run_apply }
    assert_equal 1, @client.posts.length
    assert_match(/"unknown"/, File.read(File.join(@directory, 'journal.jsonl')))
    refute File.exist?(File.join(@directory, 'profiles'))
  end

  def test_install_never_overwrites_different_existing_file
    seed_bundles
    seed_profiles
    FileUtils.mkdir_p(File.join(@directory, 'profiles'))
    File.write(File.join(@directory, 'profiles', "#{Fixtures.uuid(T::APP_IDENTIFIER)}.mobileprovision"), 'different')
    assert_raises(T::Failure) { run_apply }
    assert_equal 'different', File.read(File.join(@directory, 'profiles', "#{Fixtures.uuid(T::APP_IDENTIFIER)}.mobileprovision"))
  end

  def test_profile_name_collision_fails_before_any_post_when_bundle_is_absent
    @client.bundles = [Fixtures.bundle(T::TARGETS[1][:identifier])]
    other = Fixtures.bundle('com.other.app', id: 'B-other')
    @client.profile_list = [Fixtures.profile_metadata(name: T::TARGETS[0][:profile_name], bundle: other, certificate: @client.certificate_data)]
    assert_raises(T::Failure) { T.run(@client, now: Fixtures::NOW) }
    journal = File.join(@directory, 'journal.jsonl')
    assert_raises(T::Failure) { run_apply(journal: journal) }
    assert_empty @client.posts
    refute File.exist?(File.join(@directory, 'profiles'))
  end

  def test_profile_name_collision_is_rechecked_after_bundle_creation_and_before_profile_post
    @client.define_singleton_method(:create_bundle_id) do |name:, identifier:|
      @posts << [:bundle, identifier]
      @bundles << { id: "B#{@bundles.length}", identifier: identifier, name: name, platform: 'IOS' }
      @profile_list << Fixtures.profile_metadata(name: T::TARGETS.find { |t| t[:identifier] == identifier }[:profile_name], bundle: Fixtures.bundle('com.other.app', id: 'B-other'), certificate: @certificate_data)
    end
    assert_raises(T::Failure) { run_apply }
    assert_equal [:bundle], @client.posts.map(&:first)
  end

  def test_relative_and_unnormalized_paths_are_rejected_before_any_effect
    seed_bundles
    seed_profiles
    install = File.join(@directory, 'profiles')
    ['relative.jsonl', File.join(@directory, '..', File.basename(@directory), 'j.jsonl'), "#{@directory}/j.jsonl/", '', nil].each do |journal|
      assert_raises(T::Failure, journal.inspect) { T.run(@client, apply: true, journal_path: journal, install_directory: install, now: Fixtures::NOW) }
    end
    ['profiles', File.join(@directory, '..', File.basename(@directory), 'p'), "#{install}/", '', nil].each_with_index do |directory, index|
      assert_raises(T::Failure, directory.inspect) { T.run(@client, apply: true, journal_path: File.join(@directory, "r#{index}.jsonl"), install_directory: directory, now: Fixtures::NOW) }
    end
    assert_empty Dir.children(@directory)
    assert_empty @client.posts
  end

  def test_symlinked_journal_parent_journal_target_and_install_directory_are_rejected
    seed_bundles
    seed_profiles
    outside = File.realpath(Dir.mktmpdir('provisioning-outside'))
    begin
      link = File.join(@directory, 'link')
      File.symlink(outside, link)
      assert_raises(T::Failure) { run_apply(journal: File.join(link, 'j.jsonl')) }
      File.symlink(File.join(outside, 'target.jsonl'), File.join(@directory, 'dangling.jsonl'))
      assert_raises(T::Failure) { run_apply(journal: File.join(@directory, 'dangling.jsonl')) }
      assert_raises(T::Failure) { T.run(@client, apply: true, journal_path: File.join(@directory, 'ok.jsonl'), install_directory: link, now: Fixtures::NOW) }
      assert_raises(T::Failure) { T.run(@client, apply: true, journal_path: File.join(@directory, 'ok2.jsonl'), install_directory: File.join(link, 'child'), now: Fixtures::NOW) }
      assert_empty Dir.children(outside)
    ensure
      FileUtils.remove_entry(outside)
    end
  end

  def test_noncanonical_profile_uuids_are_rejected_before_posts_and_files
    seed_bundles
    seed_profiles
    ['../evil', '/tmp/evil', 'a/b', '..', '', 'UUID-x', "#{Fixtures.uuid('x')}\0", Fixtures.uuid('x') + '.mobileprovision'].each_with_index do |uuid, index|
      content_uuid = uuid.include?("\0") ? Fixtures.uuid(T::APP_IDENTIFIER) : uuid
      @client.profile_list[0] = @client.profile_list[0].merge(uuid: uuid, content: Fixtures.cms(T::TARGETS[0][:identifier], @certificate, uuid: content_uuid))
      assert_raises(T::Failure, uuid.inspect) { run_apply(journal: File.join(@directory, "u#{index}.jsonl")) }
      assert_raises(T::Failure, uuid.inspect) { T.run(@client, now: Fixtures::NOW) }
    end
    assert_empty @client.posts
    refute File.exist?(File.join(@directory, 'profiles'))
  end

  def test_install_rejects_symlinked_destination_and_never_writes_outside
    seed_bundles
    seed_profiles
    outside = File.realpath(Dir.mktmpdir('provisioning-outside'))
    begin
      profiles = File.join(@directory, 'profiles')
      Dir.mkdir(profiles)
      File.symlink(File.join(outside, 'stolen'), File.join(profiles, "#{Fixtures.uuid(T::APP_IDENTIFIER)}.mobileprovision"))
      assert_raises(T::Failure) { run_apply }
      assert_empty Dir.children(outside)
    ensure
      FileUtils.remove_entry(outside)
    end
  end

  def test_existing_identical_install_is_idempotent_and_directory_is_private
    seed_bundles
    seed_profiles
    run_apply
    assert_equal 0o700, File.stat(File.join(@directory, 'profiles')).mode & 0o777
    run_apply(journal: File.join(@directory, 'second.jsonl'))
    assert_equal 2, Dir.children(File.join(@directory, 'profiles')).length
    assert_empty @client.posts
  end

  def test_helper_exposes_no_certificate_or_app_record_operations
    source = File.read(File.expand_path('../fastlane/provisioning.rb', __dir__)) + File.read(File.expand_path('../fastlane/provisioning_spaceship.rb', __dir__))
    refute_match(/Certificate\.create|\.delete|revoke|App\.create|Token\.create\(.*\)\s*\.to_s|puts .*Token/, source)
    refute_match(/\.p8'|File\.read\(.*ASC_FILE_PATH/, source)
  end
end

